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


// Kata sandi: scrypt dengan salt acak.
const SCRYPT = { N: 16384, r: 8, p: 1 };
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(pw, salt, 64, SCRYPT).toString('hex');
  return `scrypt$${salt}$${key}`;
}
function verifyPassword(pw, stored) {
  const [alg, salt, key] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !key) return false;
  return sameHash(crypto.scryptSync(pw, salt, 64, SCRYPT).toString('hex'), key);
}

const getUser = async phone => (await db('GET', 'users', { query: `?phone=eq.${q(phone)}&select=*` }))[0] || null;
const createUser = row => db('POST', 'users', { body: row, prefer: 'return=minimal' });
const updateUser = (phone, patch) => db('PATCH', 'users', { query: `?phone=eq.${q(phone)}`, body: patch, prefer: 'return=minimal' });

// Cek kode OTP dan hapus jika benar. Mengembalikan { ok, status, error }.
async function checkOtp(phone, code) {
  const rec = await getOtp(phone);
  if (!rec || Date.now() > new Date(rec.expires_at).getTime()) {
    return { ok: false, status: 400, error: 'Kode sudah kedaluwarsa, minta kode baru' };
  }
  if (rec.attempts >= 5) return { ok: false, status: 429, error: 'Terlalu banyak percobaan, minta kode baru' };
  await updateOtp(phone, { attempts: rec.attempts + 1 });
  if (!/^\d{6}$/.test(code) || !sameHash(hashOtp(phone, code), rec.code_hash)) {
    return { ok: false, status: 400, error: 'Kode salah' };
  }
  await deleteOtp(phone);
  return { ok: true };
}

async function newSession(phone) {
  const token = crypto.randomBytes(32).toString('hex');
  await createSession({ token, phone, expires_at: new Date(Date.now() + 30 * 864e5).toISOString() });
  return token;
}


// Gmail untuk pendaftaran
const isGmail = e => /^[a-z0-9._%+-]+@gmail\.com$/.test(String(e || '').trim().toLowerCase());
const getUserByEmail = async email => (await db('GET', 'users', { query: `?email=eq.${q(String(email).trim().toLowerCase())}&select=*` }))[0] || null;

// Tiket pendaftaran (setelah OTP WhatsApp benar), ditandatangani dengan OTP_SECRET
function makeTicket(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', OTP_SECRET).update('ticket:' + data).digest('base64url');
  return data + '.' + sig;
}
function readTicket(t) {
  const [data, sig] = String(t || '').split('.');
  if (!data || !sig) return null;
  const exp = crypto.createHmac('sha256', OTP_SECRET).update('ticket:' + data).digest('base64url');
  if (!sameHash(exp, sig)) return null;
  const p = JSON.parse(Buffer.from(data, 'base64url').toString());
  return Date.now() > p.exp ? null : p;
}

// ===== Role dan akses admin =====
// Role: customer (default), admin, developer. Developer selalu punya semua fitur
// dan satu-satunya yang bisa mengatur role user lain serta fitur untuk role admin.
const FITUR = ['produk', 'pesanan', 'pelanggan', 'pengaturan', 'chat'];

async function getRole(phone) {
  const r = (await db('GET', 'user_roles', { query: `?phone=eq.${q(phone)}&select=role` }))[0];
  return r ? r.role : 'customer';
}

// Mengembalikan { phone, role } dari header Authorization, atau null.
async function getSessionUser(req) {
  const token = String((req.headers && req.headers.authorization) || '').replace(/^Bearer\s+/i, '');
  const s = token ? await getSession(token) : null;
  if (!s || Date.now() > new Date(s.expires_at).getTime()) return null;
  return { phone: s.phone, role: await getRole(s.phone) };
}

// Daftar fitur yang boleh dipakai sebuah role.
async function fiturUntuk(role) {
  if (role === 'developer') return FITUR.slice();
  if (role !== 'admin') return [];
  const rows = await db('GET', 'role_features', { query: `?role=eq.admin&enabled=eq.true&select=feature` });
  return rows.map(r => r.feature);
}

module.exports = {
  cors, body, normPhone, hashOtp, sameHash, sendWa, db, q,
  getOtp, saveOtp, updateOtp, deleteOtp, createSession, getSession,
  hashPassword, verifyPassword, getUser, createUser, updateUser, checkOtp, newSession,
  isGmail, getUserByEmail, makeTicket, readTicket,
  FITUR, getRole, getSessionUser, fiturUntuk,
};
