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
const FITUR = ['produk', 'pesanan', 'pelanggan', 'pengaturan', 'chat', 'pengumuman'];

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

// ===== Push notifikasi (FCM HTTP v1) =====
// FIREBASE_SERVICE_ACCOUNT: isi JSON service account dari Firebase (Project settings > Service accounts).
let fcmCache = { token: null, exp: 0 };

function akunFirebase() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT belum diatur');
  const sa = JSON.parse(raw);
  sa.private_key = String(sa.private_key).replace(/\\n/g, '\n');
  return sa;
}

async function aksesFcm(sa) {
  if (fcmCache.token && Date.now() < fcmCache.exp - 60_000) return fcmCache.token;
  const now = Math.floor(Date.now() / 1000);
  const enc = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error('Gagal ambil akses Firebase: ' + (data.error_description || res.status));
  fcmCache = { token: data.access_token, exp: Date.now() + data.expires_in * 1000 };
  return fcmCache.token;
}

// Kirim notifikasi ke daftar token perangkat. Token yang sudah tidak terdaftar dikembalikan agar bisa dihapus.
async function kirimPush(tokens, title, text, data) {
  const sa = akunFirebase();
  const access = await aksesFcm(sa);
  const url = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;
  const hasil = { berhasil: 0, gagal: 0, tidakValid: [] };
  for (let i = 0; i < tokens.length; i += 50) {
    await Promise.all(tokens.slice(i, i + 50).map(async token => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: { token, notification: { title, body: text }, ...(data ? { data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)])) } : {}) } }),
      });
      if (res.ok) { hasil.berhasil++; return; }
      hasil.gagal++;
      const err = await res.text();
      if (err.includes('UNREGISTERED')) hasil.tidakValid.push(token);
    }));
  }
  return hasil;
}

// Kirim notifikasi ke semua perangkat milik satu pelanggan. Gagal kirim tidak menghentikan proses utama.
async function kirimPushKePelanggan(phone, title, text, data) {
  try {
    const rows = await db('GET', 'push_tokens', { query: `?phone=eq.${encodeURIComponent(phone)}&select=token` });
    const tokens = rows.map(r => r.token);
    if (!tokens.length) return;
    const hasil = await kirimPush(tokens, title, text, data);
    for (const t of hasil.tidakValid) {
      await db('DELETE', 'push_tokens', { query: `?token=eq.${encodeURIComponent(t)}`, prefer: 'return=minimal' });
    }
  } catch (e) {
    console.error('push pelanggan gagal', e);
  }
}

module.exports = {
  kirimPush, kirimPushKePelanggan,
  cors, body, normPhone, hashOtp, sameHash, sendWa, db, q,
  getOtp, saveOtp, updateOtp, deleteOtp, createSession, getSession,
  hashPassword, verifyPassword, getUser, createUser, updateUser, checkOtp, newSession,
  isGmail, getUserByEmail, makeTicket, readTicket,
  FITUR, getRole, getSessionUser, fiturUntuk,
};
