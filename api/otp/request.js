// POST /api/otp/request  { "phone": "08123...", "purpose": "register" | "reset" }
const crypto = require('crypto');
const { cors, body, normPhone, hashOtp, sendWa, getOtp, saveOtp, getUser, isGmail, getUserByEmail } = require('../../lib/shared');

const RESEND_MS = 60 * 1000;
const OTP_TTL_MS = 5 * 60 * 1000;

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

  try {
    const b = body(req);
    const phone = normPhone(b.phone);
    if (!phone) return res.status(400).json({ ok: false, error: 'Nomor ponsel tidak valid' });

    const purpose = b.purpose === 'reset' ? 'reset' : 'register';
    const user = await getUser(phone);
    if (purpose === 'register') {
      if (!isGmail(b.email)) return res.status(400).json({ ok: false, error: 'Gunakan alamat Gmail (contoh: nama@gmail.com)' });
      if (user) return res.status(409).json({ ok: false, error: 'Nomor ini sudah terdaftar, silakan masuk' });
      if (await getUserByEmail(b.email)) return res.status(409).json({ ok: false, error: 'Gmail ini sudah terdaftar, silakan masuk' });
    }
    if (purpose === 'reset' && !user) {
      return res.status(404).json({ ok: false, error: 'Nomor ini belum terdaftar' });
    }

    const now = Date.now();
    const prev = await getOtp(phone);
    if (prev && now - new Date(prev.sent_at).getTime() < RESEND_MS) {
      return res.status(429).json({ ok: false, error: 'Tunggu sebentar sebelum meminta kode lagi' });
    }

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    await sendWa(phone, `Kode verifikasi Apotek Naura Farma: ${code}\nBerlaku 5 menit. Jangan bagikan kode ini kepada siapa pun.`);
    await saveOtp({
      phone,
      code_hash: hashOtp(phone, code),
      expires_at: new Date(now + OTP_TTL_MS).toISOString(),
      sent_at: new Date(now).toISOString(),
      attempts: 0,
    });

    return res.status(200).json({ ok: true, expiresIn: OTP_TTL_MS / 1000 });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
