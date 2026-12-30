// POST /api/device   header: Authorization: Bearer <token sesi>
// body: { "token": "<token FCM perangkat>", "platform": "android" }
// Saat logout, kirim body { "token": "...", "hapus": true } untuk menghapus token perangkat ini.
const { cors, body, getSessionUser, db, q } = require('../lib/shared');

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

  try {
    const me = await getSessionUser(req);
    if (!me) return res.status(401).json({ ok: false, error: 'Belum masuk' });

    const b = body(req);
    const token = String(b.token || '').trim();
    if (!/^[A-Za-z0-9:_\-.]{20,4096}$/.test(token)) {
      return res.status(400).json({ ok: false, error: 'Token tidak valid' });
    }

    if (b.hapus) {
      await db('DELETE', 'device_tokens', { query: `?token=eq.${q(token)}&phone=eq.${q(me.phone)}`, prefer: 'return=minimal' });
    } else {
      await db('POST', 'device_tokens', {
        query: '?on_conflict=token',
        body: {
          token,
          phone: me.phone,
          platform: String(b.platform || 'android').slice(0, 20),
          updated_at: new Date().toISOString(),
        },
        prefer: 'resolution=merge-duplicates,return=minimal',
      });
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
