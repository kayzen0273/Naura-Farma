// POST /api/login  { "phone", "password" }  -> masuk tanpa OTP
const { cors, body, normPhone, getUser, updateUser, verifyPassword, newSession } = require('../lib/shared');

const MAX_FAIL = 5;
const LOCK_MS = 15 * 60 * 1000;

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

  try {
    const b = body(req);
    const phone = normPhone(b.phone);
    const password = String(b.password || '');
    const wrong = () => res.status(401).json({ ok: false, error: 'Nomor atau kata sandi salah' });

    const user = phone ? await getUser(phone) : null;
    if (!user) return wrong();

    if (user.locked_until && Date.now() < new Date(user.locked_until).getTime()) {
      return res.status(429).json({ ok: false, error: 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi' });
    }

    if (!verifyPassword(password, user.password_hash)) {
      const fails = (user.failed_attempts || 0) + 1;
      await updateUser(phone, {
        failed_attempts: fails,
        locked_until: fails >= MAX_FAIL ? new Date(Date.now() + LOCK_MS).toISOString() : null,
      });
      return wrong();
    }

    await updateUser(phone, { failed_attempts: 0, locked_until: null });
    const token = await newSession(phone);
    return res.status(200).json({ ok: true, token });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
