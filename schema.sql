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
