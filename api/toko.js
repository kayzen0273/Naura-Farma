// API pembeli. GET: produk & pengaturan (publik). POST: pesanan & chat (harus masuk).
const { cors, body, getSession } = require('../lib/shared');
const { db, pengaturan, semuaProduk } = require('../lib/toko');

async function pembeli(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const s = token ? await getSession(token) : null;
  return s && Date.now() < new Date(s.expires_at).getTime() ? s.phone : null;
}
const teks = (v, n) => String(v ?? '').slice(0, n);

async function buatPesanan(phone, b) {
  const set = await pengaturan();
  const { daftar } = await semuaProduk();
  const items = [];
  for (const it of (Array.isArray(b.items) ? b.items : []).slice(0, 50)) {
    const p = daftar.find(x => x.id === Number(it.id));
    const qty = Number(it.qty);
    if (!p || !p.aktif || !Number.isInteger(qty) || qty < 1 || qty > 100) return { error: 'Ada produk yang tidak tersedia' };
    if (p.stok !== null && p.stok < qty) return { error: `Stok ${p.nama} tidak cukup` };
    items.push({ id: p.id, nama: p.nama, harga: p.harga, qty, rx: !!p.rx });
  }
  if (!items.length) return { error: 'Keranjang kosong' };
  if (!set.bayar.includes(b.bayar)) return { error: 'Metode pembayaran tidak tersedia' };

  const kirim = b.pengiriman !== 'ambil';
  let alamat = null;
  if (kirim) {
    const a = b.alamat || {};
    alamat = {};
    for (const k of ['label', 'nama', 'telp', 'detail', 'patokan', 'kel', 'kec', 'kota', 'prov', 'pos', 'alamatPeta']) alamat[k] = teks(a[k], 300);
    const koor = Array.isArray(a.koor) ? a.koor.map(Number) : [];
    alamat.koor = koor.length === 2 && koor.every(Number.isFinite) ? koor : null;
    if (!alamat.detail || !alamat.kota) return { error: 'Alamat belum lengkap' };
  }
  const subtotal = items.reduce((s, i) => s + i.harga * i.qty, 0);
  const gratis = kirim && set.gratisKecamatan.some(k => k.trim().toLowerCase() === alamat.kec.trim().toLowerCase());
  const ongkir = !kirim || gratis ? 0 : set.ongkir;
  const [row] = await db('POST', 'pesanan', {
    prefer: 'return=representation',
    body: { phone, items, subtotal, ongkir, total: subtotal + ongkir, pengiriman: kirim ? 'kirim' : 'ambil', bayar: b.bayar, alamat, status: b.bayar === 'tunai' ? 'dikemas' : 'belum_bayar' },
  });
  return { pesanan: row };
}

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  try {
    if (req.method === 'GET' && !(req.query || {}).saya) {
      const { ubahan } = await semuaProduk();
      return res.status(200).json({ ok: true, produk: ubahan, pengaturan: await pengaturan() });
    }
    const phone = await pembeli(req);
    if (!phone) return res.status(401).json({ ok: false, error: 'Silakan masuk dulu' });
    const q = `?phone=eq.${encodeURIComponent(phone)}&select=*&order=id.desc&limit=100`;
    if (req.method === 'GET') {
      const apa = req.query.saya;
      const data = await db('GET', apa === 'chat' ? 'chat' : 'pesanan', { query: q });
      return res.status(200).json({ ok: true, data });
    }
    const b = body(req);
    if (b.aksi === 'pesan') {
      const r = await buatPesanan(phone, b);
      return res.status(r.error ? 400 : 200).json({ ok: !r.error, ...r });
    }
    if (b.aksi === 'chat') {
      const t = teks(b.teks, 1000).trim();
      if (!t) return res.status(400).json({ ok: false, error: 'Pesan kosong' });
      await db('POST', 'chat', { body: { phone, dari: 'pembeli', teks: t }, prefer: 'return=minimal' });
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ ok: false, error: 'Aksi tidak dikenal' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ ok: false, error: 'Server sedang bermasalah' });
  }
};
