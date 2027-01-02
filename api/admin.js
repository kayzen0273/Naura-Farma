// Endpoint admin, satu pintu lewat ?action=...  (semua butuh login dan role yang sesuai)
//
// Produk     : products, product_save (POST), product_delete (POST)            fitur: produk
// Pesanan    : orders, order_status (POST)                                       fitur: pesanan
// Pelanggan  : customers                                                         fitur: pelanggan
// Pengaturan : settings, settings_save (POST)                                    fitur: pengaturan
// Chat       : chats, chat_thread (?phone=), chat_reply (POST)                   fitur: chat
// Pengumuman : announcements, announcement_send (POST)                           fitur: pengumuman
// Promo      : promo_get, promo_save (POST)  layer promo saat aplikasi dibuka      fitur: pengumuman
// Poin     : pelanggan_cari (?phone=), poin_beri (POST) beri poin manual          fitur: pelanggan
// Developer  : roles, role_set (POST), features, feature_set (POST)              hanya developer
const { cors, body, db, q, getSessionUser, getUser, fiturUntuk, FITUR, kirimPush, kirimPushKePelanggan } = require('../lib/shared');
const { cekAjakan, beriPoinBelanja, tarikPoinBelanja, saldoPoin } = require('../lib/poin');

const DEVELOPER_PHONE = '62895385486076';
const STATUS = ['baru', 'diproses', 'dikirim', 'selesai', 'dibatalkan'];
const ROLE_YANG_BISA_DIATUR = ['customer', 'admin'];
// Batas satu kali beri poin manual, supaya salah ketik tidak berakibat besar
const MAKS_POIN_MANUAL = 1000000;

// Nomor resi otomatis: NF + tanggal (WIB, YYMMDD) + nomor pesanan. Unik karena nomor pesanan unik.
const resiOtomatis = id => {
  const wib = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(2, 10).replace(/-/g, '');
  return `NF${wib}${String(id).padStart(5, '0')}`;
};

const kirim = (res, code, data) => res.status(code).json(data);

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  try {
    const me = await getSessionUser(req);
    if (!me) return kirim(res, 401, { ok: false, error: 'Belum masuk' });
    if (me.role === 'customer') return kirim(res, 403, { ok: false, error: 'Bukan admin' });

    const fitur = await fiturUntuk(me.role);
    const action = String(req.query.action || '');
    const b = req.method === 'POST' ? body(req) : {};

    // Pemeriksaan fitur per aksi
    const butuh = {
      products: 'produk', product_save: 'produk', product_delete: 'produk',
      orders: 'pesanan', order_status: 'pesanan',
      customers: 'pelanggan', pelanggan_cari: 'pelanggan', poin_beri: 'pelanggan',
      settings: 'pengaturan', settings_save: 'pengaturan',
      chats: 'chat', chat_thread: 'chat', chat_reply: 'chat',
      announcements: 'pengumuman', announcement_send: 'pengumuman', promo_get: 'pengumuman', promo_save: 'pengumuman', promo_jadwal_list: 'pengumuman', promo_jadwal_save: 'pengumuman', promo_jadwal_hapus: 'pengumuman',
    };
    const developerSaja = ['roles', 'role_set', 'features', 'feature_set'];

    if (action === 'me') return kirim(res, 200, { ok: true, phone: me.phone, role: me.role, fitur });
    if (developerSaja.includes(action) && me.role !== 'developer') return kirim(res, 403, { ok: false, error: 'Hanya developer' });
    if (butuh[action] && !fitur.includes(butuh[action])) return kirim(res, 403, { ok: false, error: 'Fitur ini tidak aktif untuk role kamu' });

    switch (action) {
      // ---------- Produk ----------
      case 'products': {
        const rows = await db('GET', 'products', { query: '?select=*&order=id.asc' });
        return kirim(res, 200, { ok: true, products: rows });
      }
      case 'product_save': {
        const nama = String(b.name || '').trim().slice(0, 200);
        const harga = Math.trunc(Number(b.price));
        const stok = Math.trunc(Number(b.stock) || 0);
        if (!nama) return kirim(res, 400, { ok: false, error: 'Nama produk wajib diisi' });
        if (!(harga >= 0)) return kirim(res, 400, { ok: false, error: 'Harga tidak valid' });
        if (!(stok >= 0)) return kirim(res, 400, { ok: false, error: 'Stok tidak valid' });
        const data = {
          name: nama,
          price: harga,
          stock: stok,
          category: b.category ? String(b.category).slice(0, 100) : null,
          description: b.description ? String(b.description).slice(0, 4000) : null,
          image: b.image ? String(b.image).slice(0, 2_000_000) : null,
          has_image: !!b.image,
          active: b.active !== false,
        };
        if (b.id) {
          await db('PATCH', 'products', { query: `?id=eq.${Number(b.id)}`, body: data, prefer: 'return=minimal' });
        } else {
          await db('POST', 'products', { body: data, prefer: 'return=minimal' });
        }
        return kirim(res, 200, { ok: true });
      }
      case 'product_delete': {
        await db('DELETE', 'products', { query: `?id=eq.${Number(b.id)}`, prefer: 'return=minimal' });
        return kirim(res, 200, { ok: true });
      }

      // ---------- Pesanan ----------
      case 'orders': {
        const rows = await db('GET', 'orders', { query: '?select=*&order=created_at.desc&limit=300' });
        const orders = rows.map(o => ({
          ...o,
          maps: o.lat != null && o.lng != null ? `https://www.google.com/maps/dir/?api=1&destination=${o.lat},${o.lng}` : null,
        }));
        return kirim(res, 200, { ok: true, orders });
      }
      case 'order_status': {
        if (!STATUS.includes(b.status)) return kirim(res, 400, { ok: false, error: 'Status tidak valid' });
        const id = Number(b.id);
        const [lama] = await db('GET', 'orders', { query: `?id=eq.${id}&select=phone,status,poin_dipakai,subtotal,dibayar_at,dikirim_at,selesai_at,metode,resi` });
        const sekarang = new Date().toISOString();
        const perubahan = { status: b.status };
        if (lama) {
          if (['diproses', 'dikirim', 'selesai'].includes(b.status) && !lama.dibayar_at) perubahan.dibayar_at = sekarang;
          if (b.status === 'dikirim' && !lama.dikirim_at) perubahan.dikirim_at = sekarang;
          if (b.status === 'selesai' && !lama.selesai_at) perubahan.selesai_at = sekarang;
        }
        // Pesanan dikirim tanpa resi: nomor resi dibuat otomatis
        if (b.status === 'dikirim' && lama && lama.metode === 'kirim' && !lama.resi && !perubahan.resi) {
          perubahan.resi = resiOtomatis(id);
        }
        await db('PATCH', 'orders', { query: `?id=eq.${id}`, body: perubahan, prefer: 'return=minimal' });
        // Notifikasi ke pelanggan saat status berubah
        if (lama && b.status === 'dikirim' && lama.status !== 'dikirim') {
          const resiTeks = perubahan.resi ? ` Resi: ${perubahan.resi}` : '';
          await kirimPushKePelanggan(lama.phone, 'Pesanan sedang dikirim', `Pesanan #${id} sedang dalam perjalanan.${resiTeks}`, { link: `lacak/${id}` });
        }
        if (lama && b.status === 'selesai' && lama.status !== 'selesai') {
          await kirimPushKePelanggan(lama.phone, 'Pesanan telah diterima', `Terima kasih! Pesanan #${id} sudah sampai. Kamu bisa memberi penilaian di rincian pesanan.`, { link: `rincian/${id}` });
          const dapat = await beriPoinBelanja(id, lama.phone, lama.subtotal);
          if (dapat > 0) await kirimPushKePelanggan(lama.phone, 'Poin bertambah', `Kamu dapat ${dapat} poin dari pesanan #${id}.`, { link: 'poin' });
          await cekAjakan(lama.phone);
        }
        // Pesanan yang tadinya selesai lalu berubah: poin belanjanya ditarik kembali
        if (lama && lama.status === 'selesai' && b.status !== 'selesai') {
          await tarikPoinBelanja(id, lama.phone);
        }
        // Pesanan dibatalkan: poin yang sudah dipakai dikembalikan (sekali saja)
        if (lama && b.status === 'dibatalkan' && lama.status !== 'dibatalkan' && lama.poin_dipakai > 0) {
          await db('POST', 'point_ledger', { body: { phone: lama.phone, amount: lama.poin_dipakai, alasan: 'batal', order_id: id }, prefer: 'return=minimal' });
        }
        return kirim(res, 200, { ok: true });
      }

      // ---------- Pelanggan ----------
      case 'customers': {
        const [users, roles, orders] = await Promise.all([
          db('GET', 'users', { query: '?select=phone,name,username,email,created_at&order=created_at.desc&limit=500' }),
          db('GET', 'user_roles', { query: '?select=phone,role' }),
          db('GET', 'orders', { query: '?select=phone,total,status' }),
        ]);
        const roleMap = Object.fromEntries(roles.map(r => [r.phone, r.role]));
        const jumlah = {};
        const totalBelanja = {};
        orders.forEach(o => {
          jumlah[o.phone] = (jumlah[o.phone] || 0) + 1;
          if (o.status !== 'dibatalkan') totalBelanja[o.phone] = (totalBelanja[o.phone] || 0) + (Number(o.total) || 0);
        });
        const customers = users.map(u => ({ ...u, role: roleMap[u.phone] || 'customer', pesanan: jumlah[u.phone] || 0, totalBelanja: totalBelanja[u.phone] || 0 }));
        return kirim(res, 200, { ok: true, customers });
      }

      // ---------- Poin manual dari admin ----------
      case 'pelanggan_cari': {
        const phone = String(req.query.phone || '').replace(/\D/g, '');
        if (!/^62\d{8,13}$/.test(phone)) return kirim(res, 400, { ok: false, error: 'Nomor tidak valid' });
        const u = await getUser(phone);
        if (!u) return kirim(res, 404, { ok: false, error: 'Pelanggan tidak ditemukan' });
        return kirim(res, 200, { ok: true, pelanggan: { phone, name: u.name || '', username: u.username || '', saldo: await saldoPoin(phone) } });
      }
      case 'poin_beri': {
        const phone = String(b.phone || '').replace(/\D/g, '');
        const jumlah = Number(b.jumlah);
        if (!/^62\d{8,13}$/.test(phone)) return kirim(res, 400, { ok: false, error: 'Nomor tidak valid' });
        if (!Number.isInteger(jumlah) || jumlah < 1 || jumlah > MAKS_POIN_MANUAL) {
          return kirim(res, 400, { ok: false, error: `Jumlah poin harus bilangan bulat 1 sampai ${MAKS_POIN_MANUAL.toLocaleString('id-ID')}` });
        }
        if (!(await getUser(phone))) return kirim(res, 404, { ok: false, error: 'Pelanggan tidak ditemukan' });
        await db('POST', 'point_ledger', { body: { phone, amount: jumlah, alasan: 'admin' }, prefer: 'return=minimal' });
        await kirimPushKePelanggan(phone, 'Poin dari apotek', `Kamu dapat ${jumlah.toLocaleString('id-ID')} poin dari Apotek Naura Farma.`, { link: 'poin' });
        return kirim(res, 200, { ok: true, saldo: await saldoPoin(phone) });
      }

      // ---------- Pengaturan toko ----------
      case 'settings': {
        const rows = await db('GET', 'store_settings', { query: '?select=key,value' });
        return kirim(res, 200, { ok: true, settings: Object.fromEntries(rows.map(r => [r.key, r.value])) });
      }
      case 'settings_save': {
        const entri = Object.entries(b.settings || {}).filter(([k]) => /^[a-z_]{1,50}$/.test(k));
        for (const [key, value] of entri) {
          await db('POST', 'store_settings', {
            query: '?on_conflict=key',
            body: { key, value: String(value ?? '').slice(0, 2000) },
            prefer: 'resolution=merge-duplicates,return=minimal',
          });
        }
        return kirim(res, 200, { ok: true });
      }

      // ---------- Chat ----------
      case 'chats': {
        const rows = await db('GET', 'chat_messages', { query: '?select=phone,sender,body,created_at&order=created_at.desc&limit=1000' });
        const terbaru = new Map();
        for (const m of rows) {
          if (!terbaru.has(m.phone)) terbaru.set(m.phone, { phone: m.phone, terakhir: m.body, sender: m.sender, waktu: m.created_at });
        }
        return kirim(res, 200, { ok: true, chats: [...terbaru.values()] });
      }
      case 'chat_thread': {
        const phone = String(req.query.phone || '');
        if (!/^\d{8,15}$/.test(phone)) return kirim(res, 400, { ok: false, error: 'Nomor tidak valid' });
        const rows = await db('GET', 'chat_messages', { query: `?phone=eq.${q(phone)}&select=sender,body,created_at&order=created_at.desc&limit=300` });
        return kirim(res, 200, { ok: true, messages: rows.reverse() });
      }
      case 'chat_reply': {
        const phone = String(b.phone || '');
        const teks = String(b.body || '').trim().slice(0, 1000);
        if (!/^\d{8,15}$/.test(phone) || !teks) return kirim(res, 400, { ok: false, error: 'Data balasan tidak lengkap' });
        await db('POST', 'chat_messages', { body: { phone, sender: 'store', body: teks, admin_phone: me.phone }, prefer: 'return=minimal' });
        return kirim(res, 200, { ok: true });
      }

      // ---------- Pengumuman (push ke aplikasi) ----------
      case 'announcements': {
        const rows = await db('GET', 'pengumuman', { query: '?select=id,judul,isi,link,dibuat_oleh,terkirim,created_at,ada_gambar&order=created_at.desc&limit=50' });
        return kirim(res, 200, { ok: true, announcements: rows });
      }
      case 'announcement_send': {
        const judul = String(b.title || '').trim().slice(0, 100);
        const isi = String(b.body || '').trim().slice(0, 1000);
        if (!judul || !isi) return kirim(res, 400, { ok: false, error: 'Judul dan isi wajib diisi' });
        // Link opsional: alamat web (https://...) atau halaman aplikasi (contoh: pesanan, promo, cat/obat)
        const link = String(b.link || '').trim().slice(0, 300);
        // Gambar opsional (data URL jpeg/png/webp, hasil kecilkan di browser)
        const gambar = typeof b.gambar === 'string' ? b.gambar : '';
        if (gambar && (!/^data:image\/(jpeg|png|webp);base64,/.test(gambar) || gambar.length > 400000)) {
          return kirim(res, 400, { ok: false, error: 'Gambar tidak valid atau terlalu besar' });
        }
        const linkValid = !link || /^https:\/\/[^\s]+$/.test(link) || /^[a-z]+(\/[A-Za-z0-9_-]{1,80})?$/.test(link);
        if (!linkValid) return kirim(res, 400, { ok: false, error: 'Link tidak valid. Pakai https://... atau nama halaman aplikasi' });
        const perangkat = await db('GET', 'push_tokens', { query: '?select=token' });
        const tokens = [...new Set(perangkat.map(p => p.token))];
        if (!tokens.length) return kirim(res, 400, { ok: false, error: 'Belum ada perangkat terdaftar' });
        const hasil = await kirimPush(tokens, judul, isi, link ? { link } : undefined);
        if (hasil.tidakValid.length) {
          const daftar = hasil.tidakValid.map(t => `"${q(t)}"`).join(',');
          await db('DELETE', 'push_tokens', { query: `?token=in.(${daftar})`, prefer: 'return=minimal' });
        }
        await db('POST', 'pengumuman', {
          body: { judul, isi, link: link || null, gambar: gambar || null, ada_gambar: !!gambar, dibuat_oleh: me.phone, terkirim: hasil.berhasil },
          prefer: 'return=minimal',
        });
        return kirim(res, 200, { ok: true, berhasil: hasil.berhasil, gagal: hasil.gagal, perangkatDihapus: hasil.tidakValid.length });
      }

      // ---------- Promo (layer saat aplikasi dibuka) ----------
      // Disimpan di store_settings: key 'promo' (JSON teks) dan 'promo_gambar' (data URL)
      case 'promo_get': {
        const [p] = await db('GET', 'store_settings', { query: '?key=eq.promo&select=value' });
        let promo = null;
        try { promo = p ? JSON.parse(p.value) : null; } catch { promo = null; }
        if (promo) promo.gambar = promo.ada_gambar ? `/api/store?promo_gambar=1&v=${promo.id}` : null;
        return kirim(res, 200, { ok: true, promo });
      }
      case 'promo_save': {
        const judul = String(b.judul || '').trim().slice(0, 100);
        const isi = String(b.isi || '').trim().slice(0, 500);
        const link = String(b.link || '').trim().slice(0, 300);
        const aktif = b.aktif === true;
        const linkValid = !link || /^https:\/\/[^\s]+$/.test(link) || /^[a-z]+(\/[A-Za-z0-9_-]{1,80})?$/.test(link);
        if (!linkValid) return kirim(res, 400, { ok: false, error: 'Link tidak valid. Pakai https://... atau nama halaman aplikasi' });
        if (aktif && !judul) return kirim(res, 400, { ok: false, error: 'Judul promo wajib diisi' });
        // gambar: undefined = tidak diubah, null = dihapus, teks = foto baru (jpeg/png/webp)
        let gambarBaru;
        if (b.gambar === null) gambarBaru = '';
        else if (typeof b.gambar === 'string') {
          if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(b.gambar)) return kirim(res, 400, { ok: false, error: 'Format gambar tidak didukung' });
          if (b.gambar.length > 400000) return kirim(res, 400, { ok: false, error: 'Gambar terlalu besar' });
          gambarBaru = b.gambar;
        }
        const [lama] = await db('GET', 'store_settings', { query: '?key=eq.promo&select=value' });
        let lamaPromo = {};
        try { lamaPromo = lama ? JSON.parse(lama.value) : {}; } catch { lamaPromo = {}; }
        const adaGambar = gambarBaru === undefined ? !!lamaPromo.ada_gambar : gambarBaru !== '';
        // id baru setiap disimpan, supaya layer tampil lagi untuk pengguna
        const promo = { id: Date.now(), judul, isi, link, aktif, ada_gambar: adaGambar };
        await db('POST', 'store_settings', {
          query: '?on_conflict=key',
          body: { key: 'promo', value: JSON.stringify(promo) },
          prefer: 'resolution=merge-duplicates,return=minimal',
        });
        if (gambarBaru !== undefined) {
          await db('POST', 'store_settings', {
            query: '?on_conflict=key',
            body: { key: 'promo_gambar', value: gambarBaru },
            prefer: 'resolution=merge-duplicates,return=minimal',
          });
        }
        return kirim(res, 200, { ok: true });
      }

      // ---------- Promo terjadwal (banyak promo, masing-masing punya jadwal) ----------
      case 'promo_jadwal_list': {
        const rows = await db('GET', 'promo_jadwal', { query: '?select=id,judul,isi,link,ada_gambar,mulai,selesai,aktif&order=mulai.desc&limit=100' });
        return kirim(res, 200, { ok: true, promo: rows.map(r => ({ ...r, gambar: r.ada_gambar ? `/api/store?promo_jadwal_gambar=${r.id}&v=${r.id}` : null })) });
      }
      case 'promo_jadwal_save': {
        const id = Number(b.id) || 0;
        const judul = String(b.judul || '').trim().slice(0, 100);
        const isi = String(b.isi || '').trim().slice(0, 500);
        const link = String(b.link || '').trim().slice(0, 300);
        const linkValid = !link || /^https:\/\/[^\s]+$/.test(link) || /^[a-z]+(\/[A-Za-z0-9_-]{1,80})?$/.test(link);
        if (!linkValid) return kirim(res, 400, { ok: false, error: 'Link tidak valid. Pakai https://... atau nama halaman aplikasi' });
        if (!judul) return kirim(res, 400, { ok: false, error: 'Judul promo wajib diisi' });
        const mulai = new Date(b.mulai);
        const selesai = new Date(b.selesai);
        if (isNaN(mulai) || isNaN(selesai) || selesai <= mulai) return kirim(res, 400, { ok: false, error: 'Jadwal tidak valid: tanggal selesai harus setelah tanggal mulai' });
        // gambar: undefined = tidak diubah, null = dihapus, teks = foto baru (jpeg/png/webp)
        let gambarBaru;
        if (b.gambar === null) gambarBaru = '';
        else if (typeof b.gambar === 'string') {
          if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(b.gambar)) return kirim(res, 400, { ok: false, error: 'Format gambar tidak didukung' });
          if (b.gambar.length > 400000) return kirim(res, 400, { ok: false, error: 'Gambar terlalu besar' });
          gambarBaru = b.gambar;
        }
        const data = { judul, isi, link, aktif: b.aktif !== false, mulai: mulai.toISOString(), selesai: selesai.toISOString() };
        if (gambarBaru !== undefined) { data.gambar = gambarBaru || null; data.ada_gambar = gambarBaru !== ''; }
        if (id) {
          await db('PATCH', 'promo_jadwal', { query: `?id=eq.${id}`, body: data, prefer: 'return=minimal' });
        } else {
          await db('POST', 'promo_jadwal', { body: { gambar: null, ada_gambar: false, ...data }, prefer: 'return=minimal' });
        }
        return kirim(res, 200, { ok: true });
      }
      case 'promo_jadwal_hapus': {
        const id = Number(b.id);
        if (!Number.isInteger(id) || id <= 0) return kirim(res, 400, { ok: false, error: 'ID promo tidak valid' });
        await db('DELETE', 'promo_jadwal', { query: `?id=eq.${id}`, prefer: 'return=minimal' });
        return kirim(res, 200, { ok: true });
      }

      // ---------- Profil admin (foto) ----------
      case 'profil': {
        const [p] = await db('GET', 'admin_profiles', { query: `?phone=eq.${q(me.phone)}&select=avatar` });
        return kirim(res, 200, { ok: true, phone: me.phone, role: me.role, avatar: p ? p.avatar : null });
      }
      case 'avatar_save': {
        const gambar = b.avatar == null ? null : String(b.avatar);
        if (gambar !== null && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(gambar)) {
          return kirim(res, 400, { ok: false, error: 'Format foto tidak didukung' });
        }
        if (gambar !== null && gambar.length > 400000) return kirim(res, 400, { ok: false, error: 'Foto terlalu besar' });
        await db('POST', 'admin_profiles', {
          query: '?on_conflict=phone',
          body: { phone: me.phone, avatar: gambar, updated_at: new Date().toISOString() },
          prefer: 'resolution=merge-duplicates,return=minimal',
        });
        return kirim(res, 200, { ok: true });
      }

      // ---------- Developer: role dan akses ----------
      case 'roles': {
        const rows = await db('GET', 'user_roles', { query: '?select=phone,role,updated_at&order=updated_at.desc' });
        return kirim(res, 200, { ok: true, roles: rows, developer: DEVELOPER_PHONE });
      }
      case 'role_set': {
        const phone = String(b.phone || '').replace(/\D/g, '');
        const role = String(b.role || '');
        if (!/^62\d{8,13}$/.test(phone)) return kirim(res, 400, { ok: false, error: 'Nomor tidak valid' });
        if (!ROLE_YANG_BISA_DIATUR.includes(role)) return kirim(res, 400, { ok: false, error: 'Role tidak valid' });
        if (phone === DEVELOPER_PHONE) return kirim(res, 400, { ok: false, error: 'Role developer tidak bisa diubah' });
        await db('POST', 'user_roles', {
          query: '?on_conflict=phone',
          body: { phone, role, updated_at: new Date().toISOString() },
          prefer: 'resolution=merge-duplicates,return=minimal',
        });
        return kirim(res, 200, { ok: true });
      }
      case 'features': {
        const rows = await db('GET', 'role_features', { query: '?role=eq.admin&select=feature,enabled' });
        const aktif = Object.fromEntries(FITUR.map(f => [f, false]));
        rows.forEach(r => { aktif[r.feature] = r.enabled; });
        return kirim(res, 200, { ok: true, features: aktif });
      }
      case 'feature_set': {
        if (!FITUR.includes(b.feature)) return kirim(res, 400, { ok: false, error: 'Fitur tidak valid' });
        await db('POST', 'role_features', {
          query: '?on_conflict=role,feature',
          body: { role: 'admin', feature: b.feature, enabled: !!b.enabled },
          prefer: 'resolution=merge-duplicates,return=minimal',
        });
        return kirim(res, 200, { ok: true });
      }

      default:
        return kirim(res, 400, { ok: false, error: 'Aksi tidak dikenal' });
    }
  } catch (e) {
    return kirim(res, 500, { ok: false, error: e.message });
  }
};
