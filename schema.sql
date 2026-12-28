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
