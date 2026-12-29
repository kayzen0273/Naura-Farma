// API admin. Masuk dengan ADMIN_PASSWORD (Environment Variables di Vercel).
const crypto = require('crypto');
const { body, sameHash } = require('../lib/shared');
const { STATUS, db, upsert, pengaturan, semuaProduk } = require('../lib/toko');

const UMUR = 12 * 3600 * 1000;
const tanda = exp => crypto.createHmac('sha256', process.env.OTP_SECRET + ':' + process.env.ADMIN_PASSWORD).update('admin:' + exp).digest('hex');
function sah(req) {
  const [exp, sig] = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').split('.');
  return !!sig && Number(exp) > Date.now() && sameHash(sig, tanda(exp));
}

// Kunci 15 menit setelah 5 kali salah.
async function masuk(pw) {
  const rows = await db('GET', 'pengaturan', { query: '?kunci=eq.admin_kunci&select=nilai' });
  const kunci = rows[0]?.nilai || { gagal: 0, sampai: 0 };
  if (kunci.sampai > Date.now()) return { status: 429, error: 'Terlalu banyak percobaan. Coba lagi 15 menit lagi' };
  const h = s => crypto.createHash('sha256').update(String(s)).digest('hex');
  const benar = sameHash(h(pw), h(process.env.ADMIN_PASSWORD));
  const gagal = benar ? 0 : kunci.gagal + 1;
  await upsert('pengaturan', 'kunci', { kunci: 'admin_kunci', nilai: gagal >= 5 ? { gagal: 0, sampai: Date.now() + 15 * 60000 } : { gagal, sampai: 0 } });
  if (!benar) return { status: 401, error: 'Kata sandi salah' };
  const exp = Date.now() + UMUR;
  return { status: 200, token: `${exp}.${tanda(exp)}` };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if ((process.env.ADMIN_PASSWORD || '').length < 10 || !process.env.OTP_SECRET) {
      return res.status(503).json({ ok: false, error: 'ADMIN_PASSWORD (minimal 10 karakter) dan OTP_SECRET belum diisi di Vercel' });
    }
    const b = req.method === 'POST' ? body(req) : {};
    if (b.aksi === 'masuk') {
      const r = await masuk(b.password);
      return res.status(r.status).json({ ok: !r.error, ...r });
    }
    if (!sah(req)) return res.status(401).json({ ok: false, error: 'Silakan masuk' });

    if (req.method === 'GET') {
      const apa = req.query.data;
      let data;
      if (apa === 'produk') data = (await semuaProduk()).daftar;
      else if (apa === 'pesanan') data = await db('GET', 'pesanan', { query: '?select=*&order=id.desc&limit=200' });
      else if (apa === 'pelanggan') data = await db('GET', 'users', { query: '?select=phone,name,email,created_at&order=created_at.desc&limit=500' });
      else if (apa === 'chat') data = await db('GET', 'chat', { query: '?select=*&order=id.desc&limit=500' });
      else if (apa === 'pengaturan') data = await pengaturan();
      else return res.status(400).json({ ok: false, error: 'Data tidak dikenal' });
      return res.status(200).json({ ok: true, data });
    }

    const salah = error => res.status(400).json({ ok: false, error });
    if (b.aksi === 'produk') {
      const p = b.produk || {};
      let id = p.id === null || p.id === undefined ? null : Number(p.id);
      if (id === null) id = Math.max(999, ...(await semuaProduk()).daftar.map(x => x.id)) + 1;
      const harga = Number(p.harga);
      const stok = p.stok === '' || p.stok === null || p.stok === undefined ? null : Number(p.stok);
      if (!Number.isInteger(id) || !String(p.nama || '').trim() || !Number.isInteger(harga) || harga < 0) return salah('Nama dan harga wajib diisi');
      if (stok !== null && (!Number.isInteger(stok) || stok < 0)) return salah('Stok tidak valid');
      const foto = p.foto || null;
      if (foto && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(foto) || foto.length > 400000)) return salah('Foto tidak valid atau terlalu besar');
      await upsert('produk', 'id', { id, nama: String(p.nama).trim().slice(0, 200), harga, stok, foto, kategori: p.kategori || null, rx: !!p.rx, aktif: p.aktif !== false });
    } else if (b.aksi === 'status') {
      if (!STATUS.includes(b.status)) return salah('Status tidak dikenal');
      await db('PATCH', 'pesanan', { query: `?id=eq.${Number(b.id)}`, body: { status: b.status }, prefer: 'return=minimal' });
    } else if (b.aksi === 'balas') {
      const t = String(b.teks || '').trim().slice(0, 1000);
      if (!t || !/^62\d{8,13}$/.test(b.phone)) return salah('Pesan kosong');
      await db('POST', 'chat', { body: { phone: b.phone, dari: 'admin', teks: t }, prefer: 'return=minimal' });
    } else if (b.aksi === 'pengaturan') {
      const n = b.nilai || {};
      const ongkir = Number(n.ongkir);
      if (!Number.isInteger(ongkir) || ongkir < 0) return salah('Ongkir tidak valid');
      if (!Array.isArray(n.bayar) || !n.bayar.length) return salah('Pilih minimal satu metode pembayaran');
      await upsert('pengaturan', 'kunci', { kunci: 'toko', nilai: { ongkir, gratisKecamatan: (n.gratisKecamatan || []).map(String).filter(Boolean), wa: String(n.wa || '').replace(/\D/g, ''), bayar: n.bayar.map(String) } });
    } else return salah('Aksi tidak dikenal');
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ ok: false, error: 'Server bermasalah: cek apakah schema-admin.sql sudah dijalankan' });
  }
};
