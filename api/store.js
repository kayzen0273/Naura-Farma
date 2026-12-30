// GET /api/store                -> pengaturan toko dan produk aktif (publik)
// GET /api/store?image=<id>     -> foto satu produk (publik)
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

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

  try {
    if (req.query && req.query.image !== undefined) {
      const id = Number(req.query.image);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).end();
      return await kirimFoto(req, res, id);
    }

    if (req.query && req.query.sync !== undefined) {
      const [settingRows, products] = await Promise.all([
        db('GET', 'store_settings', { query: '?select=key,value' }),
        db('GET', 'products', { query: '?active=eq.true&select=id,name,price,stock,category,description,has_image&order=id.asc' }),
      ]);
      const v = require('crypto').createHash('sha1').update(JSON.stringify([settingRows, products])).digest('hex');
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ ok: true, v });
    }

    const [settingRows, products] = await Promise.all([
      db('GET', 'store_settings', { query: '?select=key,value' }),
      db('GET', 'products', { query: '?active=eq.true&select=id,name,price,stock,category,description,has_image&order=id.asc' }),
    ]);
    const settings = Object.fromEntries(settingRows.map(r => [r.key, r.value]));
    // Foto tidak ikut di daftar. Dimuat lewat /api/store?image=ID
    const ringan = products.map(p => ({ ...p, image: p.has_image ? `/api/store?image=${p.id}` : null, has_image: undefined }));
    return res.status(200).json({ ok: true, settings, products: ringan });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
