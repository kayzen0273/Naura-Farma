// Referral dan poin. Dipakai oleh api/register.js, api/orders.js, dan api/admin.js.
const { db } = require('./shared');

// Poin untuk pengajak per orang yang diajak
const POIN_AJAKAN = 2500;
// Yang diajak harus menyelesaikan sejumlah pesanan ini sebelum poin masuk
const PESANAN_UNTUK_POIN = 3;

const buatKode = () => require('crypto').randomBytes(4).toString('hex').slice(0, 6).toUpperCase();

async function saldoPoin(phone) {
  const rows = await db('GET', 'point_ledger', { query: `?phone=eq.${encodeURIComponent(phone)}&select=amount` });
  return rows.reduce((a, r) => a + r.amount, 0);
}

// Dipanggil setiap pesanan berubah jadi selesai. Poin pengajak diberikan sekali saja.
async function cekAjakan(phone) {
  const [ajakan] = await db('GET', 'referrals', { query: `?referred_phone=eq.${encodeURIComponent(phone)}&rewarded_at=is.null&select=referrer_phone` });
  if (!ajakan) return;
  const selesai = await db('GET', 'orders', { query: `?phone=eq.${encodeURIComponent(phone)}&status=eq.selesai&select=id` });
  if (selesai.length < PESANAN_UNTUK_POIN) return;
  // Klaim dulu: hanya satu proses yang berhasil mengubah baris ini
  const klaim = await db('PATCH', 'referrals', {
    query: `?referred_phone=eq.${encodeURIComponent(phone)}&rewarded_at=is.null`,
    body: { rewarded_at: new Date().toISOString() },
    prefer: 'return=representation',
  });
  if (!klaim.length) return;
  // Poin untuk pengajak dan untuk yang diajak, masing-masing sekali
  await db('POST', 'point_ledger', { body: [
    { phone: ajakan.referrer_phone, amount: POIN_AJAKAN, alasan: 'ajakan' },
    { phone, amount: POIN_AJAKAN, alasan: 'diajak' },
  ], prefer: 'return=minimal' });
}

// Nama disamarkan, misalnya "Budi Santoso" jadi "Bu***"
const samarkan = nama => {
  const t = String(nama || '').trim();
  return t ? t.slice(0, 2) + '***' : 'Pengguna';
};

// Daftar orang yang diajak beserta progres pesanannya
async function daftarAjakan(phone) {
  const rows = await db('GET', 'referrals', { query: `?referrer_phone=eq.${encodeURIComponent(phone)}&select=referred_phone,created_at,rewarded_at&order=created_at.desc&limit=200` });
  if (!rows.length) return [];
  const daftarHp = rows.map(r => r.referred_phone).join(',');
  const [users, pesanan] = await Promise.all([
    db('GET', 'users', { query: `?phone=in.(${daftarHp})&select=phone,name,username` }),
    db('GET', 'orders', { query: `?phone=in.(${daftarHp})&status=eq.selesai&select=phone` }),
  ]);
  const nama = new Map(users.map(u => [u.phone, u]));
  const selesai = {};
  for (const o of pesanan) selesai[o.phone] = (selesai[o.phone] || 0) + 1;
  return rows.map(r => {
    const u = nama.get(r.referred_phone) || {};
    const n = Math.min(selesai[r.referred_phone] || 0, PESANAN_UNTUK_POIN);
    return {
      nama: samarkan(u.name || u.username),
      pesananSelesai: n,
      target: PESANAN_UNTUK_POIN,
      sudahDapatPoin: !!r.rewarded_at,
      tanggal: r.created_at,
    };
  });
}

// Riwayat poin terbaru, untuk halaman Poin
async function riwayatPoin(phone) {
  const rows = await db('GET', 'point_ledger', { query: `?phone=eq.${encodeURIComponent(phone)}&select=amount,alasan,order_id,created_at&order=created_at.desc&limit=50` });
  return rows.map(r => ({ jumlah: r.amount, alasan: r.alasan, pesanan: r.order_id, tanggal: r.created_at }));
}

// Poin belanja: 1% dari subtotal barang, diberikan saat pesanan selesai.
const PERSEN_POIN_BELANJA = 1;
const POIN_BELANJA_MINIMAL = 10;

// Jumlah poin belanja yang sudah masuk untuk satu pesanan (bersih setelah ditarik kembali)
async function poinBelanjaPesanan(orderId) {
  const rows = await db('GET', 'point_ledger', { query: `?order_id=eq.${orderId}&alasan=in.(belanja,belanja_batal)&select=amount` });
  return rows.reduce((a, r) => a + r.amount, 0);
}

// Dipanggil saat pesanan jadi selesai
async function beriPoinBelanja(orderId, phone, subtotal) {
  const dasar = Number(subtotal) || 0;
  if (dasar <= 0) return;
  // 1% dibulatkan ke bawah, tapi setiap pesanan selesai minimal dapat POIN_BELANJA_MINIMAL poin
  const jumlah = Math.max(POIN_BELANJA_MINIMAL, Math.floor(dasar * PERSEN_POIN_BELANJA / 100));
  if ((await poinBelanjaPesanan(orderId)) !== 0) return; // sudah pernah diberikan
  await db('POST', 'point_ledger', { body: { phone, amount: jumlah, alasan: 'belanja', order_id: orderId }, prefer: 'return=minimal' });
}

// Dipanggil saat pesanan yang sudah selesai diubah ke status lain (misalnya dibatalkan)
async function tarikPoinBelanja(orderId, phone) {
  const bersih = await poinBelanjaPesanan(orderId);
  if (bersih <= 0) return;
  await db('POST', 'point_ledger', { body: { phone, amount: -bersih, alasan: 'belanja_batal', order_id: orderId }, prefer: 'return=minimal' });
}

module.exports = { POIN_AJAKAN, PESANAN_UNTUK_POIN, buatKode, saldoPoin, cekAjakan, daftarAjakan, riwayatPoin, beriPoinBelanja, tarikPoinBelanja };
