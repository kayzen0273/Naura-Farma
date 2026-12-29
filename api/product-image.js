// GET /api/product-image?id=123  -> foto produk (publik)
const { cors, db } = require('../lib/shared');

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).end();

  try {
    const id = Number(req.query.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).end();
    const [p] = await db('GET', 'products', { query: `?id=eq.${id}&active=eq.true&select=image` });
    const m = p && p.image && /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(p.image);
    if (!m) return res.status(404).end();
    res.setHeader('Content-Type', m[1]);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(Buffer.from(m[2], 'base64'));
  } catch (e) {
    return res.status(500).end();
  }
};
