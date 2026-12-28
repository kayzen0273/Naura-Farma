// GET /api/me   header: Authorization: Bearer <token>
const { cors, getSession } = require('../lib/shared');

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

  try {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const s = token ? await getSession(token) : null;
    if (!s || Date.now() > new Date(s.expires_at).getTime()) {
      return res.status(401).json({ ok: false, error: 'Belum masuk' });
    }
    return res.status(200).json({ ok: true, phone: s.phone });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
