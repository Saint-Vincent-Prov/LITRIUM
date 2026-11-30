-- Litrium: homework (from École Directe or added by hand).

create table public.homework (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject text not null check (length(subject) between 1 and 120),
  due date not null,
  text text not null check (length(text) between 1 and 4000),
  done boolean not null default false,
  test boolean not null default false,
  given_on date,
  source text not null default 'manual' check (source in ('manual', 'ecoledirecte')),
  external_id text check (length(external_id) <= 80),
  created_at timestamptz not null default now(),
  unique (user_id, source, external_id)
);
create index homework_user_due on public.homework (user_id, due);

alter table public.homework enable row level security;
create policy "own rows" on public.homework for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.homework to authenticated;
revoke all on public.homework from anon;
