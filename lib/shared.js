// Helper bersama: CORS, nomor ponsel, OTP, Fonnte, dan database (Supabase REST).
const crypto = require('crypto');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY;
const FONNTE_TOKEN = process.env.FONNTE_TOKEN;
const FONNTE_URL = process.env.FONNTE_URL || 'https://api.fonnte.com/send';
const OTP_SECRET = process.env.OTP_SECRET || '';
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', CORS_ORIGIN);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Internal-Key');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
}

// Body JSON. Vercel biasanya sudah parse, tapi tetap aman kalau berbentuk string.
function body(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch { return {}; }
}

// 0812... / +62812... / 812... -> 62812...
function normPhone(raw) {
  let p = String(raw || '').replace(/\D/g, '');
  if (p.startsWith('0')) p = '62' + p.slice(1);
  else if (p.startsWith('8')) p = '62' + p;
  return /^62\d{8,13}$/.test(p) ? p : null;
}

function hashOtp(phone, code) {
  return crypto.createHmac('sha256', OTP_SECRET).update(`${phone}:${code}`).digest('hex');
}

function sameHash(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

async function sendWa(target, message) {
  if (!FONNTE_TOKEN) throw new Error('FONNTE_TOKEN belum diatur');
  const form = new FormData();
  form.append('target', target);
  form.append('message', message);
  form.append('countryCode', '62');
  const res = await fetch(FONNTE_URL, { method: 'POST', headers: { Authorization: FONNTE_TOKEN }, body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.status === false) throw new Error('Fonnte: ' + (data.reason || data.detail || res.status));
  return data;
}

// Supabase REST. Tabel dibuat lewat schema.sql.
async function db(method, table, { query = '', body, prefer } = {}) {
  const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` };
  if (body) headers['Content-Type'] = 'application/json';
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}${query}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`Database ${method} ${table} gagal: ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : [];
}

const q = v => encodeURIComponent(v);

const getOtp = async phone => (await db('GET', 'otp_codes', { query: `?phone=eq.${q(phone)}&select=*` }))[0] || null;
const saveOtp = row => db('POST', 'otp_codes', { query: '?on_conflict=phone', body: row, prefer: 'resolution=merge-duplicates,return=minimal' });
const updateOtp = (phone, patch) => db('PATCH', 'otp_codes', { query: `?phone=eq.${q(phone)}`, body: patch, prefer: 'return=minimal' });
const deleteOtp = phone => db('DELETE', 'otp_codes', { query: `?phone=eq.${q(phone)}`, prefer: 'return=minimal' });

const createSession = row => db('POST', 'sessions', { body: row, prefer: 'return=minimal' });
const getSession = async token => (await db('GET', 'sessions', { query: `?token=eq.${q(token)}&select=*` }))[0] || null;

module.exports = {
  cors, body, normPhone, hashOtp, sameHash, sendWa,
  getOtp, saveOtp, updateOtp, deleteOtp, createSession, getSession,
};
