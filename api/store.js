// GET /api/store  -> pengaturan toko dan produk aktif (publik)
const { cors, db } = require('../lib/shared');

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method tidak diizinkan' });

  try {
    const [settingRows, products] = await Promise.all([
      db('GET', 'store_settings', { query: '?select=key,value' }),
      db('GET', 'products', { query: '?active=eq.true&select=id,name,price,stock,image,category,description&order=id.asc' }),
    ]);
    const settings = Object.fromEntries(settingRows.map(r => [r.key, r.value]));
    return res.status(200).json({ ok: true, settings, products });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
};
