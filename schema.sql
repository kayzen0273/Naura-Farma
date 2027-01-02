-- Jalankan di Supabase: SQL Editor > New query > Run

create table if not exists otp_codes (
  phone       text primary key,
  code_hash   text not null,
  expires_at  timestamptz not null,
  sent_at     timestamptz not null,
  attempts    int not null default 0
);

create table if not exists sessions (
  token       text primary key,
  phone       text not null,
  expires_at  timestamptz not null
);

-- Tabel tidak boleh diakses publik. API memakai service key yang melewati RLS.
alter table otp_codes enable row level security;
alter table sessions enable row level security;

-- Akun dengan kata sandi (dibuat saat daftar dengan OTP)
create table if not exists users (
  phone            text primary key,
  password_hash    text not null,
  failed_attempts  int not null default 0,
  locked_until     timestamptz,
  created_at       timestamptz not null default now()
);
alter table users enable row level security;

-- Gmail untuk pendaftaran (diisi sebelum verifikasi WhatsApp)
alter table users add column if not exists email text unique;

-- Nama dan kode referral saat daftar
alter table users add column if not exists name text;
alter table users add column if not exists referral text;

-- ===== Role dan akses admin =====
-- Role: customer (default jika tidak ada baris), admin, developer.
create table if not exists user_roles (
  phone       text primary key,
  role        text not null default 'customer' check (role in ('customer', 'admin', 'developer')),
  updated_at  timestamptz not null default now()
);
alter table user_roles enable row level security;

-- Fitur admin yang boleh dipakai role admin. Diatur developer.
create table if not exists role_features (
  role     text not null check (role in ('admin')),
  feature  text not null check (feature in ('produk', 'pesanan', 'pelanggan', 'pengaturan', 'chat')),
  enabled  boolean not null default true,
  primary key (role, feature)
);
alter table role_features enable row level security;

insert into role_features (role, feature, enabled) values
  ('admin', 'produk', true), ('admin', 'pesanan', true), ('admin', 'pelanggan', true),
  ('admin', 'pengaturan', true), ('admin', 'chat', true)
on conflict (role, feature) do nothing;

-- Fitur baru: pengumuman (kirim notifikasi ke aplikasi)
alter table role_features drop constraint if exists role_features_feature_check;
alter table role_features add constraint role_features_feature_check
  check (feature in ('produk', 'pesanan', 'pelanggan', 'pengaturan', 'chat', 'pengumuman'));
insert into role_features (role, feature, enabled) values ('admin', 'pengumuman', true)
on conflict (role, feature) do nothing;

-- Developer utama. Nomor lama dihapus dulu kalau sempat dibuat.
delete from user_roles where phone = '6289538548607';
insert into user_roles (phone, role) values ('62895385486076', 'developer')
on conflict (phone) do update set role = 'developer';

-- Produk yang dikelola dari halaman admin
create table if not exists products (
  id           bigint generated always as identity primary key,
  name         text not null,
  price        int not null check (price >= 0),
  stock        int not null default 0 check (stock >= 0),
  image        text,
  has_image    boolean not null default false,
  category     text,
  description  text,
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);
alter table products enable row level security;

-- Pesanan masuk dari checkout
create table if not exists orders (
  id          bigint generated always as identity primary key,
  phone       text not null,
  items       jsonb not null,
  subtotal    int not null,
  ongkir      int not null default 0,
  total       int not null,
  metode      text not null check (metode in ('kirim', 'ambil')),
  kurir       text,
  bayar       text,
  alamat      jsonb,
  lat         double precision,
  lng         double precision,
  status      text not null default 'baru' check (status in ('baru', 'diproses', 'dikirim', 'selesai', 'dibatalkan')),
  created_at  timestamptz not null default now()
);
alter table orders enable row level security;

-- Pengaturan toko (nama, alamat, nomor WhatsApp, jam buka)
create table if not exists store_settings (
  key    text primary key,
  value  text not null default ''
);
alter table store_settings enable row level security;

-- Pesan chat antara pelanggan dan tim apotek
create table if not exists chat_messages (
  id          bigint generated always as identity primary key,
  phone       text not null,
  sender      text not null check (sender in ('customer', 'store')),
  body        text not null,
  admin_phone text,
  created_at  timestamptz not null default now()
);
alter table chat_messages enable row level security;
create index if not exists chat_messages_phone_idx on chat_messages (phone, created_at);

-- Foto profil admin (dikelola sendiri oleh tiap admin)
create table if not exists admin_profiles (
  phone       text primary key,
  avatar      text,
  updated_at  timestamptz not null default now()
);
alter table admin_profiles enable row level security;

-- Stok produk diubah lewat fungsi ini supaya aman dari pesanan yang masuk bersamaan.
create or replace function decrement_stock(p_id bigint, p_qty int) returns boolean
language plpgsql as $$
begin
  update products set stock = stock - p_qty where id = p_id and stock >= p_qty;
  return found;
end $$;

create or replace function increment_stock(p_id bigint, p_qty int) returns void
language sql as $$
  update products set stock = stock + p_qty where id = p_id;
$$;

-- Hanya API (service key) yang boleh memanggil fungsi ini.
revoke execute on function decrement_stock(bigint, int) from public, anon, authenticated;
revoke execute on function increment_stock(bigint, int) from public, anon, authenticated;

-- Username untuk profil (unik, tanpa huruf besar dibedakan)
alter table users add column if not exists username text;
create unique index if not exists users_username_unique on users (lower(username)) where username is not null;

-- Ulasan produk dari pesanan yang sudah selesai (satu ulasan per produk per pesanan)
create table if not exists reviews (
  id           bigint generated always as identity primary key,
  order_id     bigint not null references orders(id) on delete cascade,
  phone        text not null,
  product_name text not null,
  rating       int not null check (rating between 1 and 5),
  comment      text not null default '',
  helpful      int not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (order_id, product_name)
);
create index if not exists reviews_phone_idx on reviews (phone);
alter table reviews enable row level security;

-- ===== Referral dan poin =====
-- Kode referral pribadi tiap akun (6 karakter, unik)
alter table users add column if not exists kode_ref text unique;
update users set kode_ref = upper(substr(md5(random()::text || phone), 1, 6)) where kode_ref is null;

-- Poin yang dipakai sebagai potongan harga pada subtotal barang
alter table orders add column if not exists poin_dipakai int not null default 0;
alter table orders add column if not exists dibayar_at timestamptz, add column if not exists dikirim_at timestamptz, add column if not exists selesai_at timestamptz, add column if not exists resi text;

-- Siapa mengajak siapa. Satu orang hanya bisa diajak sekali.
create table if not exists referrals (
  referred_phone  text primary key references users(phone),
  referrer_phone  text not null references users(phone),
  created_at      timestamptz not null default now(),
  rewarded_at     timestamptz
);
alter table referrals enable row level security;

-- Token notifikasi (FCM) dari aplikasi Android, satu baris per perangkat
create table if not exists push_tokens (
  token       text primary key,
  phone       text not null,
  platform    text not null,
  updated_at  timestamptz not null default now()
);
alter table push_tokens enable row level security;

-- Riwayat pengumuman yang sudah dikirim (kolom link: tujuan saat notifikasi diketuk)
create table if not exists pengumuman (
  id          bigint generated always as identity primary key,
  judul       text not null,
  isi         text not null,
  dibuat_oleh text,
  terkirim    int not null default 0,
  created_at  timestamptz not null default now()
);

alter table pengumuman add column if not exists link text;
alter table pengumuman add column if not exists gambar text;
alter table pengumuman add column if not exists ada_gambar boolean not null default false;
alter table pengumuman enable row level security;

-- Riwayat poin. Saldo = jumlah amount per akun. Positif = masuk, negatif = dipakai.
create table if not exists point_ledger (
  id          bigint generated always as identity primary key,
  phone       text not null,
  amount      int not null,
  alasan      text not null,   -- 'ajakan' (pengajak), 'diajak' (yang diajak), 'pakai', 'batal'
  order_id    bigint,
  created_at  timestamptz not null default now()
);
alter table point_ledger enable row level security;
