-- Thursday streak reminder: "Your 3-week cooking streak ends Sunday. What
-- are you making this week?"
--
-- The second (and last) scheduled push of the week, sent only when there's a
-- real reason: someone has a streak of 2+ weeks running through last week and
-- hasn't shared anything yet this week. Everyone else gets nothing.
--
-- When: Thursday 18:00 UTC (1pm US Eastern, 10am Pacific, 6–7pm UK). Three
-- days are left to keep the streak.
--
-- Streaks come from cooking_streak_for() (Phase E), the same calculation the
-- app shows. The app works it out in the phone's time zone, but the server
-- doesn't store one, so this uses UTC weeks. Near a week boundary (a Sunday
-- night or Monday morning post) the count can differ by one from the profile.
-- Worst case: someone who posted early Monday in Asia or Australia gets a
-- reminder they didn't need. Storing the phone's time zone would fix this,
-- and needs an app build.
--
-- Recipients: not suspended, at least one push token, streaks.enabled on, and
-- the "Weekly recap" preference on (notification_preferences.digest). One
-- switch covers both scheduled pushes until the settings label can say so in
-- a later build. Delivery is the digest's: Expo push via pg_net, batches of
-- 100, no notification row (inbox and old apps untouched).
--
-- Never twice a week: streak_reminder_sends has one row per person and week,
-- claimed before sending.
--
-- Switch: app_config streak_reminder.enabled (any value other than true = off).
--
-- Additive only: one config row, one table closed to clients, two functions
-- callable by no client role, and one cron job.

insert into public.app_config (key, value) values ('streak_reminder.enabled', 'true')
on conflict (key) do nothing;

create table public.streak_reminder_sends (
  user_id uuid not null references public.profiles (id) on delete cascade,
  week    date not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, week)
);

alter table public.streak_reminder_sends enable row level security;
revoke all on public.streak_reminder_sends from anon, authenticated;

-- What one person's reminder says, or null when there's nothing at stake
-- (no streak of 2+ weeks, or they already shared this week). Pure, for tests.
create function public.streak_reminder_message(p_user uuid, p_now timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_weeks integer;
  v_this integer;
begin
  select s.weeks, s.this_week_posts into v_weeks, v_this
  from public.cooking_streak_for(p_user, 'UTC', p_now) s;

  -- With nothing this week, weeks is the run that ended last week.
  if coalesce(v_this, 0) > 0 or coalesce(v_weeks, 0) < 2 then
    return null;
  end if;

  return jsonb_build_object(
    'title', 'Keep your streak going',
    'body', 'Your ' || v_weeks || '-week cooking streak ends Sunday. What are you making this week?',
    'sound', 'default',
    'data', jsonb_build_object('type', 'streak_reminder')
  );
end;
$$;

-- Sends this week's reminders; returns how many people they went to. Run by
-- pg_cron as the database owner; no client role may call it.
create function public.send_streak_reminders(p_now timestamptz default now())
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_week date := date_trunc('week', p_now at time zone 'UTC')::date;
  v_messages jsonb;
  v_people integer;
  v_chunk jsonb;
begin
  if not public.config_flag('streak_reminder.enabled') or not public.config_flag('streaks.enabled') then
    return 0;
  end if;

  with candidates as (
    select r.user_id, public.streak_reminder_message(r.user_id, p_now) as m
    from (select distinct t.user_id from public.push_tokens t) r
    join public.profiles pr on pr.id = r.user_id and pr.suspended_at is null
    where coalesce(
      (select np.digest from public.notification_preferences np where np.user_id = r.user_id), true)
      and not exists (
        select 1 from public.streak_reminder_sends s where s.user_id = r.user_id and s.week = v_week
      )
  ),
  claimed as (
    insert into public.streak_reminder_sends (user_id, week)
    select c.user_id, v_week from candidates c where c.m is not null
    on conflict (user_id, week) do nothing
    returning user_id
  )
  select jsonb_agg(c.m || jsonb_build_object('to', t.token)), count(distinct c.user_id)::integer
  into v_messages, v_people
  from claimed cl
  join candidates c on c.user_id = cl.user_id
  join public.push_tokens t on t.user_id = cl.user_id;

  if v_messages is null then
    return 0;
  end if;

  -- pg_net isn't available everywhere (e.g. local tests): skip quietly, as
  -- send_weekly_digest() does. A failed Expo request isn't retried.
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'net' and p.proname = 'http_post'
  ) then
    for v_chunk in
      select jsonb_agg(e.value order by e.ordinality)
      from jsonb_array_elements(v_messages) with ordinality e
      group by (e.ordinality - 1) / 100
    loop
      execute 'select net.http_post(url := $1, body := $2, headers := $3)'
      using 'https://exp.host/--/api/v2/push/send',
            v_chunk,
            '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb;
    end loop;
  end if;

  return v_people;
end;
$$;

revoke all on function public.streak_reminder_message(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.send_streak_reminders(timestamptz) from public, anon, authenticated;

-- Thursday 18:00 UTC. Re-running replaces the job of the same name.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    execute $cron$select cron.schedule('streak-reminder', '0 18 * * 4', 'select public.send_streak_reminders()')$cron$;
  end if;
end;
$$;
