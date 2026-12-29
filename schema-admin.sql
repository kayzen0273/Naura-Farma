-- Jalankan di Supabase: SQL Editor > New query > Run (setelah schema.sql)

create table if not exists produk (
  id        int primary key,          -- produk bawaan: nomor urut; produk baru: mulai 1000
  nama      text not null,
  harga     int not null check (harga >= 0),
  stok      int,                      -- kosong = tidak dihitung
  foto      text,
  kategori  text,
  rx        boolean not null default false,
  aktif     boolean not null default true
);

create table if not exists pesanan (
  id          bigint generated always as identity primary key,
  phone       text not null,
  items       jsonb not null,
  subtotal    int not null,
  ongkir      int not null,
  total       int not null,
  pengiriman  text not null,
  bayar       text not null,
  alamat      jsonb,
  status      text not null default 'dikemas',
  created_at  timestamptz not null default now()
);

create table if not exists chat (
  id          bigint generated always as identity primary key,
  phone       text not null,
  dari        text not null check (dari in ('pembeli','admin')),
  teks        text not null,
  created_at  timestamptz not null default now()
);

create table if not exists pengaturan (
  kunci  text primary key,
  nilai  jsonb not null
);

-- Semua tabel hanya boleh diakses lewat API (service key).
alter table produk enable row level security;
alter table pesanan enable row level security;
alter table chat enable row level security;
alter table pengaturan enable row level security;
