# Naura-Farma
## Catatan pengembang

- Harga pesanan dicek di server lewat `lib/catalog.json`. Setiap kali daftar produk tetap di `index.html` berubah, jalankan `node scripts/build-catalog.js`.
- Produk yang ditambahkan dari `admin.html` disimpan di tabel `products`. Produk tetap yang sudah ada di `index.html` belum bisa diubah dari admin.
- Jalankan `schema.sql` di Supabase SQL Editor sebelum deploy.
