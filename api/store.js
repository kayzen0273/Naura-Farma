// GET /api/store                -> pengaturan toko dan produk aktif (publik)
// GET /api/store?image=<id>     -> foto satu produk (publik)
// GET /api/store?promo_gambar=1 -> gambar layer promo (publik)
// GET /api/store?pengumuman=1   -> pengumuman terbaru 7 hari terakhir (publik, untuk widget)
// GET /api/store?pengumuman_gambar=<id> -> gambar satu pengumuman (publik)
// Promo aktif ikut di respons utama sebagai 'promo' (promo terjadwal didahulukan)
// GET /api/store?promo_jadwal_gambar=<id> -> gambar satu promo terjadwal (publik)
// Digabung jadi satu function karena batas function Vercel (paket Hobby: 12).
const { cors, db } = require('../lib/shared');

async function kirimFoto(req, res, id) {
  const [p] = await db('GET', 'products', { query: `?id=eq.${id}&active=eq.true&select=image` });
  const m = p && p.image && /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(p.image);
  if (!m) return res.status(404).end();
  res.setHeader('Content-Type', m[1]);
  res.setHeader('Cache-Control', 'public, max-age=3600');
  return res.status(200).send(Buffer.from(m[2], 'base64'));
}

async function kirimGambarPromo(res) {
  const [g] = await db('GET', 'store_settings', { query: '?key=eq.promo_gambar&select=value' });
  const m = g && /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(g.value);
  if (!m) return res.status(404).end();
  res.setHeader('Content-Type', m[1]);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.status(200).send(Buffer.from(m[2], 'base64'));
}

async function kirimGambarPromoJadwal(res, id) {
  const [j] = await db('GET', 'promo_jadwal', { query: `?id=eq.${id}&aktif=eq.true&select=gambar` });
  const m = j && j.gambar && /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(j.gambar);
  if (!m) return res.status(404).end();
  res.setHeader('Content-Type', m[1]);
  res.setHeader('Cache-Control', 'public, max-age=3600');
  return res.status(200).send(Buffer.from(m[2], 'base64'));
}

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

  try {
    // Pengumuman terbaru untuk widget layar utama
    if (req.query && req.query.pengumuman_gambar !== undefined) {
      const id = Math.trunc(Number(req.query.pengumuman_gambar));
      const [g] = id > 0 ? await db('GET', 'pengumuman', { query: `?id=eq.${id}&select=gambar` }) : [];
      const m = g && g.gambar && /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(g.gambar);
      if (!m) return res.status(404).end();
      res.setHeader('Content-Type', m[1]);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.status(200).send(Buffer.from(m[2], 'base64'));
    }
    if (req.query && req.query.pengumuman !== undefined) {
      const sejak = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const [p] = await db('GET', 'pengumuman', { query: `?select=id,judul,isi,link,ada_gambar,created_at&created_at=gte.${encodeURIComponent(sejak)}&order=created_at.desc&limit=1` });
      res.setHeader('Cache-Control', 'public, max-age=300');
      if (!p) return res.status(200).json({ ok: true, pengumuman: null });
      const gambar_url = p.ada_gambar ? `/api/store?pengumuman_gambar=${p.id}` : '';
      return res.status(200).json({ ok: true, pengumuman: { judul: p.judul, isi: p.isi, link: p.link, gambar_url } });
    }

    // Versi APK terbaru untuk cek pembaruan di aplikasi (dibaca dari release GitHub)
    if (req.query && req.query.versi !== undefined) {
      const r = await fetch('https://github.com/kayzen0273/Naura-Farma/releases/download/apk-terbaru/version.json');
      if (!r.ok) return res.status(404).json({ ok: false });
      const v = await r.json();
      res.setHeader('Cache-Control', 'public, max-age=600');
      return res.status(200).json({ ok: true, versionCode: Number(v.versionCode) || 0, url: 'https://github.com/kayzen0273/Naura-Farma/releases/latest/download/naura-farma.apk' });
    }

    if (req.query && req.query.promo_gambar !== undefined) return await kirimGambarPromo(res);

    if (req.query && req.query.promo_jadwal_gambar !== undefined) {
      const id = Number(req.query.promo_jadwal_gambar);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).end();
      return await kirimGambarPromoJadwal(res, id);
    }

    if (req.query && req.query.image !== undefined) {
      const id = Number(req.query.image);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).end();
      return await kirimFoto(req, res, id);
    }

    const sekarang = new Date().toISOString();
    const [settingRows, products, jadwal] = await Promise.all([
      // Gambar promo tidak ikut di sini (ukurannya besar). Dimuat lewat ?promo_gambar=1
      db('GET', 'store_settings', { query: '?select=key,value&key=neq.promo_gambar' }),
      db('GET', 'products', { query: '?active=eq.true&select=id,name,price,stock,category,description,has_image&order=id.asc' }),
      db('GET', 'promo_jadwal', { query: `?aktif=eq.true&mulai=lte.${encodeURIComponent(sekarang)}&selesai=gte.${encodeURIComponent(sekarang)}&select=id,judul,isi,link,ada_gambar&order=mulai.desc&limit=1` }),
    ]);
    const settings = Object.fromEntries(settingRows.filter(r => r.key !== 'promo').map(r => [r.key, r.value]));
    let promo = null;
    try {
      const p = JSON.parse((settingRows.find(r => r.key === 'promo') || {}).value || 'null');
      if (p && p.aktif) promo = { id: p.id, judul: p.judul, isi: p.isi, link: p.link || '', gambar: p.ada_gambar ? `/api/store?promo_gambar=1&v=${p.id}` : null };
    } catch { promo = null; }
    if (jadwal && jadwal[0]) { const j = jadwal[0]; promo = { id: 'j' + j.id, judul: j.judul, isi: j.isi, link: j.link || '', gambar: j.ada_gambar ? `/api/store?promo_jadwal_gambar=${j.id}&v=${j.id}` : null }; }
    // Foto tidak ikut di daftar. Dimuat lewat /api/store?image=ID
    const ringan = products.map(p => ({ ...p, image: p.has_image ? `/api/store?image=${p.id}` : null, has_image: undefined }));
    return res.status(200).json({ ok: true, settings, products: ringan, promo });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
