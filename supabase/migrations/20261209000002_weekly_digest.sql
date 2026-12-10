-- Weekly digest push: "Maya and 2 other friends shared what they made this
-- week. What did you make?"
--
-- Nothing else brings a lapsed person back, so once a week (Monday 00:00 UTC:
-- Sunday evening in the Americas, Monday morning in Europe and Asia) everyone
-- with push on hears how many of the people they follow shared something in
-- the last 7 days. No one who followed nobody active gets anything.
--
-- Who counts, for a recipient: people they follow (a follows row, so private
-- accounts only after an accepted request) who published a public or
-- followers-only creation in the window, are not suspended, and aren't
-- blocked either way. That is exactly what can_view_post() lets a follower
-- see, worked out without auth.uid() because the job runs as no one. Drafts,
-- private posts and removed posts (status 'removed') never count. Anonymous
-- takes and likes aren't read at all. The one name shown is the most recent
-- poster's username, which the recipient could already see in their feed.
--
-- Recipients: not suspended, at least one push token, and the new "Weekly
-- recap" preference on (default on, like every other kind). Delivery is the
-- same Expo push service and pg_net call as notifications_send_push(); no
-- notification row is written, so the activity inbox and 1.0–1.2 apps are
-- untouched (an old app opening this push just opens the app).
--
-- Never twice a week: weekly_digest_sends has one row per person and week,
-- claimed before sending, so a retried or doubled job sends nothing more.
--
-- Switch: app_config weekly_digest.enabled (any value other than true = off).
-- Schedule: pg_cron, when the extension is available (it is on Supabase; not
-- in local tests, where the function is called directly).
--
-- Additive only: one config row, one preference column (default on), one
-- table closed to clients, two functions callable by no client role, and one
-- cron job.

insert into public.app_config (key, value) values ('weekly_digest.enabled', 'true')
on conflict (key) do nothing;

alter table public.notification_preferences add column digest boolean not null default true;
grant update (digest) on public.notification_preferences to authenticated;

create table public.weekly_digest_sends (
  user_id uuid not null references public.profiles (id) on delete cascade,
  week    date not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, week)
);

alter table public.weekly_digest_sends enable row level security;
revoke all on public.weekly_digest_sends from anon, authenticated;

-- What one person's digest says, or null when nobody they follow shared
-- anything in the 7 days before p_now (pure, for testing).
create function public.weekly_digest_message(p_user uuid, p_now timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_name text;
  v_posted boolean;
  v_body text;
begin
  with friends as (
    select f.following_id as id, max(p.published_at) as last_at
    from public.follows f
    join public.profiles pr on pr.id = f.following_id and pr.suspended_at is null
    join public.posts p on p.author_id = f.following_id
      and p.status = 'published'
      and p.visibility in ('public', 'followers')
      and p.published_at > p_now - interval '7 days'
      and p.published_at <= p_now
    where f.follower_id = p_user
      and not exists (
        select 1 from public.user_blocks b
        where (b.blocker_id = p_user and b.blocked_id = f.following_id)
           or (b.blocker_id = f.following_id and b.blocked_id = p_user)
      )
    group by f.following_id
  )
  select
    count(*)::integer,
    (select pr.username from friends fr join public.profiles pr on pr.id = fr.id
     order by fr.last_at desc, fr.id limit 1)
  into v_count, v_name
  from friends;

  if v_count = 0 or v_name is null then
    return null;
  end if;

  v_posted := exists (
    select 1 from public.posts p
    where p.author_id = p_user and p.status = 'published'
      and p.published_at > p_now - interval '7 days' and p.published_at <= p_now
  );

  v_body := v_name || case
      when v_count = 1 then ''
      when v_count = 2 then ' and 1 other friend'
      else ' and ' || (v_count - 1) || ' other friends'
    end
    || ' shared what they made this week. '
    || case when v_posted then 'See what’s cooking.' else 'What did you make?' end;

  return jsonb_build_object(
    'title', 'Your week on Cheffy',
    'body', v_body,
    'sound', 'default',
    'data', jsonb_build_object('type', 'weekly_digest')
  );
end;
$$;

-- Sends this week's digests; returns how many people it went to. Run by
-- pg_cron as the database owner; no client role may call it.
create function public.send_weekly_digest(p_now timestamptz default now())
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
  if not public.config_flag('weekly_digest.enabled') then
    return 0;
  end if;

  with candidates as (
    select r.user_id, public.weekly_digest_message(r.user_id, p_now) as m
    from (select distinct t.user_id from public.push_tokens t) r
    join public.profiles pr on pr.id = r.user_id and pr.suspended_at is null
    where coalesce(
      (select np.digest from public.notification_preferences np where np.user_id = r.user_id), true)
      -- A rerun doesn't recompute messages for people already sent to.
      and not exists (
        select 1 from public.weekly_digest_sends s where s.user_id = r.user_id and s.week = v_week
      )
  ),
  claimed as (
    insert into public.weekly_digest_sends (user_id, week)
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

  -- pg_net isn't available everywhere (e.g. local tests): skip quietly. The
  -- week is still claimed there, which is what the tests rely on; production
  -- has pg_net, and a failed Expo request isn't retried (better a missed
  -- digest than a double one).
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'net' and p.proname = 'http_post'
  ) then
    -- Expo accepts up to 100 messages per request.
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

revoke all on function public.weekly_digest_message(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.send_weekly_digest(timestamptz) from public, anon, authenticated;

-- Monday 00:00 UTC. cron.schedule with a job name replaces an existing job of
-- that name, so re-running this is harmless.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    execute $cron$select cron.schedule('weekly-digest', '0 0 * * 1', 'select public.send_weekly_digest()')$cron$;
  end if;
end;
$$;
