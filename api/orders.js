// POST /api/orders  (perlu login)  -> buat pesanan dari checkout
// GET  /api/orders  (perlu login)  -> riwayat pesanan milik sendiri
const { cors, body, db, getSessionUser } = require('../lib/shared');

const STATUS_AWAL = 'baru';

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: 'Silakan masuk terlebih dahulu' });

    if (req.method === 'GET') {
      const rows = await db('GET', 'orders', { query: `?phone=eq.${encodeURIComponent(me.phone)}&select=id,items,total,status,created_at&order=created_at.desc` });
      return res.status(200).json({ ok: true, orders: rows });
    }

    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

    const b = body(req);
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length || items.length > 100) return res.status(400).json({ ok: false, error: 'Keranjang kosong' });

    const bersih = items.map(it => ({
      name: String(it.name || '').slice(0, 200),
      price: Math.trunc(Number(it.price)),
      qty: Math.trunc(Number(it.qty)),
    }));
    if (bersih.some(it => !it.name || !(it.price >= 0) || !(it.qty >= 1 && it.qty <= 99))) {
      return res.status(400).json({ ok: false, error: 'Data barang tidak valid' });
    }

    const metode = b.metode === 'ambil' ? 'ambil' : 'kirim';
    const subtotal = bersih.reduce((a, it) => a + it.price * it.qty, 0);
    const ongkir = Math.max(0, Math.trunc(Number(b.ongkir) || 0));
    const alamat = metode === 'kirim' && b.alamat && typeof b.alamat === 'object' ? b.alamat : null;
    if (metode === 'kirim' && !alamat) return res.status(400).json({ ok: false, error: 'Alamat pengiriman belum dipilih' });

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
        kurir: b.kurir ? String(b.kurir).slice(0, 50) : null,
        bayar: b.bayar ? String(b.bayar).slice(0, 50) : null,
        alamat,
        lat,
        lng,
        status: STATUS_AWAL,
      },
      prefer: 'return=representation',
    });
    return res.status(201).json({ ok: true, id: order?.id, total: subtotal + ongkir });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
