// GET  /api/me   header: Authorization: Bearer <token>  -> data akun dan hak akses
// POST /api/me   { "nama", "username" }                  -> ubah nama dan username
//      { "kataSandiLama", "kataSandiBaru" }            -> ganti kata sandi
//      { "perangkat": { "token", "platform", "hapus" } } -> simpan atau hapus token push perangkat
const { cors, body, db, q, getSession, getRole, fiturUntuk, getUser, updateUser, verifyPassword, hashPassword } = require('../lib/shared');
const { saldoPoin } = require('../lib/poin');

const USERNAME_RE = /^[a-z0-9][a-z0-9_.]{2,19}$/;

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

  try {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const s = token ? await getSession(token) : null;
    if (!s || Date.now() > new Date(s.expires_at).getTime()) {
      return res.status(401).json({ ok: false, error: 'Belum masuk' });
    }

    if (req.method === 'POST') {
      const b = body(req);

      // Token push perangkat (aplikasi Android). Saat logout kirim hapus: true.
      if (b.perangkat !== undefined) {
        const p = b.perangkat || {};
        const token = String(p.token || '').trim();
        if (!/^[A-Za-z0-9:_\-.]{20,4096}$/.test(token)) return res.status(400).json({ ok: false, error: 'Token tidak valid' });
        if (p.hapus) {
          await db('DELETE', 'push_tokens', { query: `?token=eq.${q(token)}&phone=eq.${q(s.phone)}`, prefer: 'return=minimal' });
        } else {
          await db('POST', 'push_tokens', {
            query: '?on_conflict=token',
            body: { token, phone: s.phone, platform: String(p.platform || 'android').slice(0, 20), updated_at: new Date().toISOString() },
            prefer: 'resolution=merge-duplicates,return=minimal',
          });
        }
        return res.status(200).json({ ok: true });
      }

      const patch = {};
      if (b.nama !== undefined) {
        const nama = String(b.nama || '').trim().slice(0, 80);
        if (!nama) return res.status(400).json({ ok: false, error: 'Nama tidak boleh kosong' });
        patch.name = nama;
      }
      if (b.username !== undefined) {
        const username = String(b.username || '').trim().toLowerCase();
        if (!USERNAME_RE.test(username)) {
          return res.status(400).json({ ok: false, error: 'Username 3–20 karakter: huruf kecil, angka, titik, atau garis bawah' });
        }
        const dipakai = (await db('GET', 'users', { query: `?username=eq.${q(username)}&phone=neq.${q(s.phone)}&select=phone` }))[0];
        if (dipakai) return res.status(409).json({ ok: false, error: 'Username ini sudah dipakai' });
        patch.username = username;
      }
      if (b.kataSandiBaru !== undefined) {
        const lama = String(b.kataSandiLama || '');
        const baru = String(b.kataSandiBaru || '');
        if (baru.length < 8) return res.status(400).json({ ok: false, error: 'Kata sandi baru minimal 8 karakter' });
        const u = await getUser(s.phone);
        if (!u || !u.password_hash) return res.status(400).json({ ok: false, error: 'Akun ini belum punya kata sandi' });
        if (u.locked_until && new Date(u.locked_until).getTime() > Date.now()) {
          return res.status(429).json({ ok: false, error: 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.' });
        }
        if (!verifyPassword(lama, u.password_hash)) {
          const gagal = (u.failed_attempts || 0) + 1;
          const kunci = gagal >= 5 ? { failed_attempts: 0, locked_until: new Date(Date.now() + 15 * 60 * 1000).toISOString() } : { failed_attempts: gagal };
          await updateUser(s.phone, kunci);
          return res.status(401).json({ ok: false, error: 'Kata sandi lama salah' });
        }
        patch.password_hash = hashPassword(baru);
        patch.failed_attempts = 0;
        patch.locked_until = null;
      }
      if (Object.keys(patch).length) await updateUser(s.phone, patch);
    }

    const role = await getRole(s.phone);
    const fitur = await fiturUntuk(role);
    const u = await getUser(s.phone);
    // Data akun dari pendaftaran: nomor WhatsApp dan email tidak bisa diubah dari aplikasi
    const telp = u && u.phone ? '0' + u.phone.slice(2) : '';
    return res.status(200).json({
      ok: true, phone: s.phone, role, fitur,
      nama: (u && u.name) || '', username: (u && u.username) || '', email: (u && u.email) || '', telp,
      kodeRef: (u && u.kode_ref) || '', poin: await saldoPoin(s.phone),
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
