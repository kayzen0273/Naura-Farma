// POST /api/orders  (perlu login)  -> buat pesanan dari checkout
// GET  /api/orders  (perlu login)  -> riwayat pesanan milik sendiri
//
// Harga dan ongkir dihitung di server. Nilai dari aplikasi hanya dipakai untuk
// nama barang dan jumlahnya, lalu dicocokkan dengan katalog.
const { cors, body, db, getSessionUser } = require('../lib/shared');
const katalogTetap = require('../lib/catalog.json');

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

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: 'Silakan masuk terlebih dahulu' });

    if (req.method === 'GET') {
      const rows = await db('GET', 'orders', { query: `?phone=eq.${encodeURIComponent(me.phone)}&select=id,items,total,status,metode,created_at&order=created_at.desc&limit=100` });
      return res.status(200).json({ ok: true, orders: rows });
    }

    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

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
          total: subtotal + ongkir,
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
    return res.status(201).json({ ok: true, id: order?.id, total: subtotal + ongkir, ongkir });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
