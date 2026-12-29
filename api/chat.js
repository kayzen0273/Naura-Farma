// GET  /api/chat  (perlu login) -> riwayat chat sendiri
// POST /api/chat  (perlu login) -> kirim pesan ke tim apotek   { body }
const { cors, body, db, getSessionUser } = require('../lib/shared');

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: 'Silakan masuk terlebih dahulu' });
    const phone = encodeURIComponent(me.phone);

    if (req.method === 'GET') {
      const rows = await db('GET', 'chat_messages', { query: `?phone=eq.${phone}&select=sender,body,created_at&order=created_at.desc&limit=200` });
      return res.status(200).json({ ok: true, messages: rows.reverse() });
    }

    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

    // Batasi 10 pesan per menit per nomor
    const sejak = new Date(Date.now() - 60 * 1000).toISOString();
    const baru = await db('GET', 'chat_messages', { query: `?phone=eq.${phone}&sender=eq.customer&created_at=gte.${encodeURIComponent(sejak)}&select=id` });
    if (baru.length >= 10) return res.status(429).json({ ok: false, error: 'Terlalu banyak pesan. Tunggu sebentar.' });

    const teks = String(body(req).body || '').trim().slice(0, 1000);
    if (!teks) return res.status(400).json({ ok: false, error: 'Pesan kosong' });

    await db('POST', 'chat_messages', { body: { phone: me.phone, sender: 'customer', body: teks }, prefer: 'return=minimal' });
    return res.status(201).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
