-- Attempt log for /api/client/activate rate limiting.
-- Written and read only by the server with the service role key.
-- Safe to apply before or after the code deploy: the route skips limiting
-- (with a warning in the logs) while this table does not exist.

create table if not exists public.client_activation_attempts (
  id bigint generated always as identity primary key,
  email text not null,
  ip text not null,
  success boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists client_activation_attempts_email_idx
  on public.client_activation_attempts (email, created_at desc);

create index if not exists client_activation_attempts_ip_idx
  on public.client_activation_attempts (ip, created_at desc);

alter table public.client_activation_attempts enable row level security;

-- No policies: browser roles get nothing. Revoke table grants as well.
revoke all on public.client_activation_attempts from anon, authenticated;
