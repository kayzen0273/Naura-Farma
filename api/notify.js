// POST /api/notify   header: X-Internal-Key: <NOTIFY_KEY>
// body: { "phone": "08123...", "message": "Pesanan Anda sudah dikirim" }
const { cors, body, normPhone, sendWa } = require('../lib/shared');

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

  const key = process.env.NOTIFY_KEY;
  if (!key || req.headers['x-internal-key'] !== key) {
    return res.status(401).json({ ok: false, error: 'Tidak diizinkan' });
  }

  try {
    const b = body(req);
    const phone = normPhone(b.phone);
    if (!phone || !b.message) return res.status(400).json({ ok: false, error: 'phone dan message wajib diisi' });

    await sendWa(phone, String(b.message).slice(0, 4000));
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
