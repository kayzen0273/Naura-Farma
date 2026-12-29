// Helper toko: pengaturan, produk, dan database.
const KATALOG = require('./katalog.json');

const DEFAULT = { ongkir: 18000, gratisKecamatan: ['Kertasemaya'], wa: '', bayar: ['tunai', 'qris', 'bca', 'bri', 'bni', 'mandiri', 'dana', 'gopay', 'ovo'] };
const STATUS = ['belum_bayar', 'dikemas', 'dikirim', 'selesai', 'batal'];

async function db(method, table, { query = '', body, prefer } = {}) {
  const key = process.env.SUPABASE_SERVICE_KEY;
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  if (body) headers['Content-Type'] = 'application/json';
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${process.env.SUPABASE_URL}/rest/v1/${table}${query}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`Database ${method} ${table} gagal: ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : [];
}

const upsert = (table, key, row) => db('POST', table, { query: `?on_conflict=${key}`, body: row, prefer: 'resolution=merge-duplicates,return=minimal' });

async function pengaturan() {
  const rows = await db('GET', 'pengaturan', { query: '?kunci=eq.toko&select=nilai' });
  return { ...DEFAULT, ...(rows[0] ? rows[0].nilai : {}) };
}

// Produk bawaan digabung dengan perubahan dari admin.
async function semuaProduk() {
  const rows = await db('GET', 'produk', { query: '?select=*&order=id' });
  const map = new Map(KATALOG.map(p => [p.id, { ...p, stok: p.habis ? 0 : null, aktif: true, foto: null, kategori: null }]));
  for (const r of rows) map.set(r.id, { ...map.get(r.id), ...r });
  return { daftar: [...map.values()], ubahan: rows };
}

module.exports = { DEFAULT, STATUS, db, upsert, pengaturan, semuaProduk };
