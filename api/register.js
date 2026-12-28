// POST /api/register  { "phone", "code", "password" }  -> daftar sekali dengan OTP
const { cors, body, normPhone, getUser, createUser, checkOtp, hashPassword, newSession } = require('../lib/shared');

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

  try {
    const b = body(req);
    const phone = normPhone(b.phone);
    const password = String(b.password || '');
    if (!phone) return res.status(400).json({ ok: false, error: 'Nomor ponsel tidak valid' });
    if (password.length < 8) return res.status(400).json({ ok: false, error: 'Kata sandi minimal 8 karakter' });
    if (await getUser(phone)) return res.status(409).json({ ok: false, error: 'Nomor ini sudah terdaftar, silakan masuk' });

    const c = await checkOtp(phone, String(b.code || '').trim());
    if (!c.ok) return res.status(c.status).json({ ok: false, error: c.error });

    await createUser({ phone, password_hash: hashPassword(password) });
    const token = await newSession(phone);
    return res.status(200).json({ ok: true, token });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
