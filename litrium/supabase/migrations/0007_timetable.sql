-- Litrium: timetable imported from École Directe.

create table public.lessons (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day date not null,
  start_time time not null,
  end_time time not null check (end_time > start_time),
  subject text not null check (length(subject) between 1 and 120),
  room text check (length(room) <= 80),
  teacher text check (length(teacher) <= 120),
  color text check (color ~ '^#[0-9a-fA-F]{6}$'),
  cancelled boolean not null default false,
  modified boolean not null default false,
  kind text check (length(kind) <= 40),
  external_id text check (length(external_id) <= 80),
  created_at timestamptz not null default now()
);
create index lessons_user_day on public.lessons (user_id, day, start_time);

alter table public.lessons enable row level security;
create policy "own rows" on public.lessons for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.lessons to authenticated;
revoke all on public.lessons from anon;
