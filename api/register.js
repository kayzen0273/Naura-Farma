// POST /api/register  { "ticket", "password" }  -> buat akun setelah OTP WhatsApp terverifikasi
const { cors, body, db, q, getUser, getUserByEmail, createUser, hashPassword, newSession, readTicket } = require('../lib/shared');
const { buatKode } = require('../lib/poin');

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

  try {
    const b = body(req);
    const t = readTicket(b.ticket);
    if (!t) return res.status(400).json({ ok: false, error: 'Sesi pendaftaran sudah habis, ulangi dari awal' });
    const password = String(b.password || '');
    if (password.length < 8) return res.status(400).json({ ok: false, error: 'Kata sandi minimal 8 karakter' });
    if (await getUser(t.phone)) return res.status(409).json({ ok: false, error: 'Nomor ini sudah terdaftar, silakan masuk' });
    if (await getUserByEmail(t.email)) return res.status(409).json({ ok: false, error: 'Gmail ini sudah terdaftar, silakan masuk' });

    await createUser({ phone: t.phone, email: t.email, name: t.name || null, referral: t.referral || null, kode_ref: buatKode(), password_hash: hashPassword(password) });
    if (t.referral) {
      const pengajak = (await db('GET', 'users', { query: `?kode_ref=eq.${q(t.referral)}&select=phone` }))[0];
      if (pengajak && pengajak.phone !== t.phone) {
        await db('POST', 'referrals', { body: { referred_phone: t.phone, referrer_phone: pengajak.phone }, prefer: 'return=minimal' });
      }
    }
    const token = await newSession(t.phone);
    return res.status(200).json({ ok: true, token, phone: t.phone });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
