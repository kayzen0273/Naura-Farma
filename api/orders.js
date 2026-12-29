// POST /api/orders  (perlu login)  -> buat pesanan dari checkout
// GET  /api/orders  (perlu login)  -> riwayat pesanan milik sendiri
//
// Harga dan ongkir dihitung di server. Nilai dari aplikasi hanya dipakai untuk
// nama barang dan jumlahnya, lalu dicocokkan dengan katalog.
const { cors, body, db, getSessionUser } = require('../lib/shared');
const katalogTetap = require('../lib/catalog.json');

const ONGKIR_KURIR = 18000;
const KECAMATAN_GRATIS_ONGKIR = 'kertasemaya';

// Harga produk: dari database (produk admin) lalu katalog tetap.
async function ambilKatalog() {
  const rows = await db('GET', 'products', { query: '?active=eq.true&select=id,name,price,stock' });
  const map = new Map();
  for (const [nama, harga] of Object.entries(katalogTetap)) map.set(nama, { harga, stok: null, id: null });
  for (const p of rows) map.set(p.name, { harga: p.price, stok: p.stock, id: p.id });
  return map;
}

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

    const b = body(req);
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length || items.length > 100) return res.status(400).json({ ok: false, error: 'Keranjang kosong' });

    const metode = b.metode === 'ambil' ? 'ambil' : 'kirim';
    const alamat = metode === 'kirim' && b.alamat && typeof b.alamat === 'object' ? b.alamat : null;
    if (metode === 'kirim' && !alamat) return res.status(400).json({ ok: false, error: 'Alamat pengiriman belum dipilih' });

    const katalog = await ambilKatalog();
    const bersih = [];
    for (const it of items) {
      const nama = String(it.name || '').slice(0, 200);
      const qty = Math.trunc(Number(it.qty));
      if (!nama || !(qty >= 1 && qty <= 99)) return res.status(400).json({ ok: false, error: 'Data barang tidak valid' });
      const produk = katalog.get(nama);
      if (!produk) return res.status(400).json({ ok: false, error: `Produk "${nama}" tidak tersedia` });
      if (produk.stok !== null && produk.stok < qty) return res.status(400).json({ ok: false, error: `Stok "${nama}" tidak cukup` });
      bersih.push({ name: nama, price: produk.harga, qty });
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

    const lat = alamat && Number.isFinite(Number(alamat.koor?.[0])) ? Number(alamat.koor[0]) : null;
    const lng = alamat && Number.isFinite(Number(alamat.koor?.[1])) ? Number(alamat.koor[1]) : null;

    const [order] = await db('POST', 'orders', {
      body: {
        phone: me.phone,
        items: bersih,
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

    // Kurangi stok produk dari database (tidak atomik; cukup untuk skala toko kecil)
    for (const it of bersih) {
      const produk = katalog.get(it.name);
      if (produk && produk.stok !== null) {
        await db('PATCH', 'products', {
          query: `?id=eq.${Number(produk.id)}`,
          body: { stock: produk.stok - it.qty },
          prefer: 'return=minimal',
        });
      }
    }

    return res.status(201).json({ ok: true, id: order?.id, total: subtotal + ongkir, ongkir });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
