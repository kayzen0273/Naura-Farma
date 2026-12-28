// POST /api/otp/verify  { "phone": "08123...", "code": "123456" }
const crypto = require('crypto');
const {
  cors, body, normPhone, hashOtp, sameHash,
  getOtp, updateOtp, deleteOtp, createSession,
} = require('../../lib/shared');

const MAX_ATTEMPTS = 5;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

  try {
    const b = body(req);
    const phone = normPhone(b.phone);
    const code = String(b.code || '').trim();
    const rec = phone ? await getOtp(phone) : null;

    if (!rec || Date.now() > new Date(rec.expires_at).getTime()) {
      return res.status(400).json({ ok: false, error: 'Kode sudah kedaluwarsa, minta kode baru' });
    }
    if (rec.attempts >= MAX_ATTEMPTS) {
      return res.status(429).json({ ok: false, error: 'Terlalu banyak percobaan, minta kode baru' });
    }

    await updateOtp(phone, { attempts: rec.attempts + 1 });
    if (!/^\d{6}$/.test(code) || !sameHash(hashOtp(phone, code), rec.code_hash)) {
      return res.status(400).json({ ok: false, error: 'Kode salah' });
    }

    await deleteOtp(phone);
    const token = crypto.randomBytes(32).toString('hex');
    await createSession({
      token,
      phone,
      expires_at: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
    });

    return res.status(200).json({ ok: true, token });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
