-- Litrium: saved École Directe connection for automatic updates.
-- "sealed" is encrypted by the server (AES-256-GCM) and holds École Directe's own
-- "remember me" token, never the password. Only its owner can read or delete it.

create table public.school_links (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  provider text not null default 'ecoledirecte' check (provider = 'ecoledirecte'),
  sealed text not null check (length(sealed) between 20 and 8000),
  student_id bigint,
  label text check (length(label) <= 120),
  last_sync timestamptz,
  status text not null default 'ok' check (status in ('ok', 'reconnect')),
  message text check (length(message) <= 300),
  updated_at timestamptz not null default now()
);

alter table public.school_links enable row level security;
create policy "own row" on public.school_links for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.school_links to authenticated;
revoke all on public.school_links from anon;
