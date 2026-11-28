-- Litrium: monthly budget of AI web searches, shared by every account,
-- so the assistant stops searching (and can never cause a bill) once it is spent.

create table public.search_usage (
  month text primary key check (month ~ '^\d{4}-\d{2}$'),
  count int not null default 0
);
alter table public.search_usage enable row level security; -- no policies: only the function below touches it
revoke all on public.search_usage from anon, authenticated;

-- Adds p_add searches (0 just reads) to the current month and returns the month's total.
create or replace function public.use_search_quota(p_add int) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if p_add < 0 or p_add > 20 then raise exception 'bad_amount' using errcode = '22023'; end if;
  insert into public.search_usage (month, count) values (to_char(now() at time zone 'utc', 'YYYY-MM'), p_add)
  on conflict (month) do update set count = public.search_usage.count + excluded.count
  returning count into n;
  return n;
end;
$$;
revoke all on function public.use_search_quota(int) from public, anon;
grant execute on function public.use_search_quota(int) to authenticated;
