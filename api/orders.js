// POST /api/orders  (perlu login)  -> buat pesanan dari checkout
// GET  /api/orders  (perlu login)  -> riwayat pesanan milik sendiri
//
// Harga dan ongkir dihitung di server. Nilai dari aplikasi hanya dipakai untuk
// nama barang dan jumlahnya, lalu dicocokkan dengan katalog.
const crypto = require('crypto');
const { cors, body, db, getSessionUser } = require('../lib/shared');
const katalogTetap = require('../lib/catalog.json');
const { saldoPoin, daftarAjakan, riwayatPoin } = require('../lib/poin');

const ONGKIR_KURIR = 18000;
const KECAMATAN_GRATIS_ONGKIR = 'kertasemaya';
const BATAS_PESANAN = { jendela: 10 * 60 * 1000, maks: 5 };

// Harga produk: dari database (produk admin) lalu katalog tetap.
async function ambilKatalog() {
  const rows = await db('GET', 'products', { query: '?active=eq.true&select=id,name,price,stock' });
  const map = new Map();
  for (const [nama, harga] of Object.entries(katalogTetap)) map.set(nama, { harga, stok: null, id: null });
  for (const p of rows) map.set(p.name, { harga: p.price, stok: p.stock, id: p.id });
  return map;
}

// Kurangi stok secara atomik lewat fungsi database. Mengembalikan false kalau stok tidak cukup.
const kurangiStok = (id, qty) => db('POST', 'rpc/decrement_stock', { body: { p_id: id, p_qty: qty } });
const tambahStok = (id, qty) => db('POST', 'rpc/increment_stock', { body: { p_id: id, p_qty: qty } });

// Ulasan: daftar produk yang belum dinilai dan ulasan milik sendiri
async function daftarUlasan(me) {
  const phone = encodeURIComponent(me.phone);
  const [pesanan, ulasan] = await Promise.all([
    db('GET', 'orders', { query: `?phone=eq.${phone}&status=eq.selesai&select=id,items,created_at&order=created_at.desc&limit=100` }),
    db('GET', 'reviews', { query: `?phone=eq.${phone}&select=id,order_id,product_name,rating,comment,created_at&order=updated_at.desc&limit=200` }),
  ]);
  const sudah = new Set(ulasan.map(u => `${u.order_id}|${u.product_name}`));
  const belum = [];
  for (const o of pesanan) {
    for (const it of o.items || []) {
      if (!sudah.has(`${o.id}|${it.name}`)) {
        belum.push({ orderId: o.id, produk: it.name, qty: it.qty, harga: it.price, tanggal: o.created_at });
      }
    }
  }
  return {
    belum,
    sudah: ulasan.map(u => ({ id: u.id, orderId: u.order_id, produk: u.product_name, bintang: u.rating, komentar: u.comment, tanggal: u.created_at })),
  };
}

// Simpan atau perbarui ulasan. Hanya untuk produk dari pesanan yang sudah selesai.
async function simpanUlasan(me, b, res) {
  const orderId = Math.trunc(Number(b.orderId));
  const produk = String(b.produk || '').slice(0, 200);
  const bintang = Math.trunc(Number(b.bintang));
  const komentar = String(b.komentar || '').trim().slice(0, 500);
  if (!(orderId > 0) || !produk) return res.status(400).json({ ok: false, error: 'Data ulasan tidak lengkap' });
  if (!(bintang >= 1 && bintang <= 5)) return res.status(400).json({ ok: false, error: 'Pilih bintang 1 sampai 5' });

  const [order] = await db('GET', 'orders', { query: `?id=eq.${orderId}&phone=eq.${encodeURIComponent(me.phone)}&status=eq.selesai&select=id,items` });
  if (!order || !(order.items || []).some(it => it.name === produk)) {
    return res.status(400).json({ ok: false, error: 'Hanya produk dari pesanan yang sudah selesai yang bisa dinilai' });
  }

  await db('POST', 'reviews', {
    query: '?on_conflict=order_id,product_name',
    body: { order_id: orderId, phone: me.phone, product_name: produk, rating: bintang, comment: komentar, updated_at: new Date().toISOString() },
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
  return res.status(200).json({ ok: true });
}

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: 'Silakan masuk terlebih dahulu' });

    if (req.method === 'GET') {
      const aksi = new URL(req.url, 'http://x').searchParams.get('aksi');
      if (aksi === 'ulasan') {
        return res.status(200).json({ ok: true, ...(await daftarUlasan(me)) });
      }
      // Sidik jari kondisi akun: pesanan, saldo poin, dan chat terakhir. Dipakai untuk cek perubahan tiap 2 detik.
      if (aksi === 'sync') {
        const phone = encodeURIComponent(me.phone);
        const [pesanan, saldo, chat] = await Promise.all([
          db('GET', 'orders', { query: `?phone=eq.${phone}&select=id,status,total&order=id.desc&limit=50` }),
          saldoPoin(me.phone),
          db('GET', 'chat_messages', { query: `?phone=eq.${phone}&select=sender,body,created_at&order=created_at.desc&limit=1` }),
        ]);
        const v = crypto.createHash('sha1').update(JSON.stringify([pesanan, saldo, chat[0] || null])).digest('hex');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).json({ ok: true, v });
      }
      if (aksi === 'poin') {
        const [saldo, ajakan, riwayat] = await Promise.all([saldoPoin(me.phone), daftarAjakan(me.phone), riwayatPoin(me.phone)]);
        return res.status(200).json({ ok: true, saldo, ajakan, riwayat });
      }
      const rows = await db('GET', 'orders', { query: `?phone=eq.${encodeURIComponent(me.phone)}&select=id,items,total,status,metode,created_at&order=created_at.desc&limit=100` });
      return res.status(200).json({ ok: true, orders: rows });
    }

    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

    const bu = body(req);
    if (bu.aksi === 'ulasan') return simpanUlasan(me, bu, res);

    // Batasi jumlah pesanan per nomor supaya tidak bisa dibanjiri
    const sejak = new Date(Date.now() - BATAS_PESANAN.jendela).toISOString();
    const baru = await db('GET', 'orders', { query: `?phone=eq.${encodeURIComponent(me.phone)}&created_at=gte.${encodeURIComponent(sejak)}&select=id` });
    if (baru.length >= BATAS_PESANAN.maks) {
      return res.status(429).json({ ok: false, error: 'Terlalu banyak pesanan dalam waktu singkat. Coba lagi beberapa menit lagi.' });
    }

    const b = body(req);
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length || items.length > 100) return res.status(400).json({ ok: false, error: 'Keranjang kosong' });

    const metode = b.metode === 'ambil' ? 'ambil' : 'kirim';
    const alamat = metode === 'kirim' && b.alamat && typeof b.alamat === 'object' ? b.alamat : null;
    if (metode === 'kirim' && !alamat) return res.status(400).json({ ok: false, error: 'Alamat pengiriman belum dipilih' });
    if (metode === 'kirim' && !(Number.isFinite(Number(alamat.koor?.[0])) && Number.isFinite(Number(alamat.koor?.[1])))) {
      return res.status(400).json({ ok: false, error: 'Tandai lokasi alamat di peta dulu' });
    }

    const katalog = await ambilKatalog();
    const bersih = [];
    for (const it of items) {
      const nama = String(it.name || '').slice(0, 200);
      const qty = Math.trunc(Number(it.qty));
      if (!nama || !(qty >= 1 && qty <= 99)) return res.status(400).json({ ok: false, error: 'Data barang tidak valid' });
      const produk = katalog.get(nama);
      if (!produk) return res.status(400).json({ ok: false, error: `Produk "${nama}" tidak tersedia` });
      bersih.push({ name: nama, price: produk.harga, qty, id: produk.id, stok: produk.stok });
    }

    // Ongkir dihitung di server sesuai metode dan alamat
    const subtotal = bersih.reduce((a, it) => a + it.price * it.qty, 0);

    // Poin dipakai sebagai potongan subtotal barang saja, tidak untuk ongkir.
    // Dibatasi oleh jumlah yang diminta, subtotal, dan saldo akun.
    const diminta = Math.max(0, Math.trunc(Number(b.pakaiPoin)) || 0);
    const poinDipakai = diminta ? Math.min(diminta, subtotal, await saldoPoin(me.phone)) : 0;
    let kurir = null, ongkir = 0;
    if (metode === 'kirim') {
      if (b.kurir !== 'jne') return res.status(400).json({ ok: false, error: 'Pilih kurir pengiriman' });
      kurir = 'jne';
      const gratis = String(alamat.kec || '').trim().toLowerCase() === KECAMATAN_GRATIS_ONGKIR;
      ongkir = gratis ? 0 : ONGKIR_KURIR;
    }

    // Kurangi stok dulu (atomik). Kalau ada yang gagal, stok yang sudah dikurangi dikembalikan.
    const dikurangi = [];
    const kembalikan = async () => { for (const d of dikurangi) await tambahStok(d.id, d.qty); };
    for (const it of bersih) {
      if (it.id == null) continue;
      const ok = await kurangiStok(it.id, it.qty);
      if (ok !== true) {
        await kembalikan();
        return res.status(400).json({ ok: false, error: `Stok "${it.name}" tidak cukup` });
      }
      dikurangi.push({ id: it.id, qty: it.qty });
    }

    const lat = alamat && Number.isFinite(Number(alamat.koor?.[0])) ? Number(alamat.koor[0]) : null;
    const lng = alamat && Number.isFinite(Number(alamat.koor?.[1])) ? Number(alamat.koor[1]) : null;

    let order;
    try {
      [order] = await db('POST', 'orders', {
        body: {
          phone: me.phone,
          items: bersih.map(({ name, price, qty }) => ({ name, price, qty })),
          subtotal,
          ongkir,
          poin_dipakai: poinDipakai,
          total: subtotal - poinDipakai + ongkir,
          metode,
          kurir,
          bayar: b.bayar ? String(b.bayar).slice(0, 50) : null,
          alamat,
          lat,
          lng,
          status: 'baru',
        },
        prefer: 'return=representation',
      });
    } catch (e) {
      await kembalikan();
      throw e;
    }
    if (poinDipakai > 0) {
      await db('POST', 'point_ledger', { body: { phone: me.phone, amount: -poinDipakai, alasan: 'pakai', order_id: order?.id }, prefer: 'return=minimal' });
    }
    return res.status(201).json({ ok: true, id: order?.id, total: subtotal - poinDipakai + ongkir, ongkir, poinDipakai });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
