// POST /api/register/verify  { "phone", "email", "code" }  -> cek OTP WhatsApp, beri tiket pendaftaran
const { cors, body, db, q, normPhone, isGmail, getUser, getUserByEmail, checkOtp, makeTicket } = require('../../lib/shared');

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

  try {
    const b = body(req);
    const phone = normPhone(b.phone);
    const email = String(b.email || '').trim().toLowerCase();
    if (!phone) return res.status(400).json({ ok: false, error: 'Nomor ponsel tidak valid' });
    if (!isGmail(email)) return res.status(400).json({ ok: false, error: 'Gunakan alamat Gmail (contoh: nama@gmail.com)' });
    if (await getUser(phone)) return res.status(409).json({ ok: false, error: 'Nomor ini sudah terdaftar, silakan masuk' });
    if (await getUserByEmail(email)) return res.status(409).json({ ok: false, error: 'Gmail ini sudah terdaftar, silakan masuk' });

    const c = await checkOtp(phone, String(b.code || '').trim());
    if (!c.ok) return res.status(c.status).json({ ok: false, error: c.error });

    const name = String(b.name || '').trim().slice(0, 80);
    const referral = String(b.referral || '').trim().toUpperCase().slice(0, 20);
    if (!name) return res.status(400).json({ ok: false, error: 'Nama lengkap wajib diisi' });
    if (referral) {
      const pengajak = (await db('GET', 'users', { query: `?kode_ref=eq.${q(referral)}&select=phone` }))[0];
      if (!pengajak) return res.status(400).json({ ok: false, error: 'Kode referral tidak ditemukan' });
    }

    const ticket = makeTicket({ phone, email, name, referral, exp: Date.now() + 15 * 60 * 1000 });
    return res.status(200).json({ ok: true, ticket });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
