-- Scores now belong to a Supabase Auth user (anonymous or linked to Google/Apple).
-- device_id stays nullable so scores played before accounts keep counting in day_stats.
alter table public.scores alter column device_id drop not null;
alter table public.scores add column user_id uuid references auth.users (id) on delete cascade; -- delete account => delete scores
alter table public.scores add column late boolean not null default false;                       -- solved later from the archive
alter table public.scores add constraint scores_day_user_key unique (day, user_id);              -- first play of a day wins; retries are no-ops
create index scores_user_idx on public.scores (user_id);

-- Players can read their own history (restore on a new phone). Writes still go only through the edge function.
create policy "players read own scores" on public.scores for select to authenticated using ((select auth.uid()) = user_id);

-- Archive solves don't shape the worldwide curve.
create or replace function public.compute_day_stats(d date) returns void
language sql security definer set search_path = public as $$
  insert into day_stats (day, players, mean, sd, skill, updated_at)
  select d, count(*), avg(score), coalesce(stddev_pop(score), 0),
    coalesce((select jsonb_object_agg(sk, jsonb_build_object('acc', acc, 'ms', ms)) from (
      select a->>0 as sk, avg((a->>1)::int) as acc, avg((a->>2)::int) filter (where (a->>1)::int = 1) as ms
      from scores s, jsonb_array_elements(s.answers) a where s.day = d and not s.late group by 1) x), '{}')
  , now()
  from scores where day = d and not late
  having count(*) > 0
  on conflict (day) do update set players = excluded.players, mean = excluded.mean, sd = excluded.sd, skill = excluded.skill, updated_at = now();
$$;
revoke execute on function public.compute_day_stats(date) from public, anon, authenticated;
