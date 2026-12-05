-- Phase E: weekly cooking streak.
--
-- A week counts when you shared at least one published creation (cooking,
-- baking or drinks: every primary) in that calendar week, Monday to Sunday in
-- your own time zone. More entries in one week don't add more. The streak is
-- the run of consecutive counting weeks ending this week, or ending last week
-- while this week is still under way (a streak never ends mid-week).
--
-- Nothing is stored: it's worked out from posts each time, walking back one
-- week at a time over the existing feed index and stopping at the first empty
-- week, so it never reads all of someone's history. Because it's derived:
--   * deleting a post, or moderators removing it, simply stops it counting;
--   * published_at is fixed at first publish, so an edit can move a post only
--     within its 2-day made_on window (nothing that wasn't possible at publish);
--   * duplicate submissions can't add anything (weeks, not posts, count);
--   * history counts from day one, no backfill needed;
--   * a slow upload can't break a streak: a post counts on the day it was made
--     (made_on) if it was published within 2 days of it. Older backdated diary
--     entries count in the week they were published, so a streak can't be
--     filled in after the fact.
-- Daylight saving: weeks are computed on local dates (published_at at time
-- zone), so a 23- or 25-hour day doesn't shift a week boundary.
--
-- Private and followers-only posts count: the streak is shown only to its
-- owner (my_cooking_streak takes no user id), so it reveals nothing.
--
-- Additive only: one config row and two functions. Old apps never call them.

insert into public.app_config (key, value) values ('streaks.enabled', 'true')
on conflict (key) do nothing;

-- The day a post counts for, in a time zone (see the header).
create function public.streak_day(p_made_on date, p_published_at timestamptz, p_tz text)
returns date
language sql
stable
set search_path = ''
as $$
  select case
    when p_made_on >= (p_published_at at time zone p_tz)::date - 2
      then least(p_made_on, (p_published_at at time zone p_tz)::date)
    else (p_published_at at time zone p_tz)::date
  end;
$$;

revoke all on function public.streak_day(date, timestamptz, text) from public, anon, authenticated;

-- Streak for any user at any moment (tests and the owner-only wrapper below).
-- Not callable by clients.
create function public.cooking_streak_for(p_user uuid, p_tz text, p_now timestamptz)
returns table (weeks integer, this_week_posts integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz text := 'UTC';
  v_week date;
  v_streak integer := 0;
  v_this integer;
  -- 10 years: a hard bound on the walk.
  c_max_weeks constant integer := 520;
begin
  -- Only IANA-style names ("UTC", "America/New_York", "Etc/GMT+5"). POSIX
  -- specs like "<ABC>+5" also parse, and each distinct one stays cached in the
  -- connection, so arbitrary strings fall back to UTC.
  if p_tz is not null and char_length(p_tz) <= 64
     and p_tz ~ '^(UTC|[A-Za-z]+(/[A-Za-z0-9_+-]+){1,2})$' then
    begin
      perform p_now at time zone p_tz;
      v_tz := p_tz;
    exception when others then
      v_tz := 'UTC';
    end;
  end if;

  -- Monday of the current local week.
  v_week := date_trunc('week', p_now at time zone v_tz)::date;

  -- A post counts for its streak day; it can be published up to 2 days after
  -- that day, so each week's index range runs 2 days past the week.
  select count(*)::integer into v_this
  from public.posts p
  where p.author_id = p_user and p.status = 'published'
    and p.published_at >= (v_week::timestamp at time zone v_tz)
    and p.published_at < ((v_week + 9)::timestamp at time zone v_tz)
    and p.published_at <= p_now
    and public.streak_day(p.made_on, p.published_at, v_tz) >= v_week
    and public.streak_day(p.made_on, p.published_at, v_tz) < v_week + 7;

  if v_this > 0 then
    v_streak := 1;
  end if;

  loop
    exit when v_streak >= c_max_weeks;
    v_week := v_week - 7;
    exit when not exists (
      select 1 from public.posts p
      where p.author_id = p_user and p.status = 'published'
        and p.published_at >= (v_week::timestamp at time zone v_tz)
        and p.published_at < ((v_week + 9)::timestamp at time zone v_tz)
        and p.published_at <= p_now
        and public.streak_day(p.made_on, p.published_at, v_tz) >= v_week
        and public.streak_day(p.made_on, p.published_at, v_tz) < v_week + 7
    );
    v_streak := v_streak + 1;
  end loop;

  weeks := v_streak;
  this_week_posts := v_this;
  return next;
end;
$$;

revoke all on function public.cooking_streak_for(uuid, text, timestamptz) from public, anon, authenticated;

-- The caller's own streak, in their phone's time zone (an IANA name such as
-- 'America/New_York'; anything unrecognised means UTC). No row when the
-- feature is off or nobody is signed in.
create function public.my_cooking_streak(p_tz text)
returns table (weeks integer, this_week_posts integer)
language sql
stable
security definer
set search_path = ''
as $$
  select s.weeks, s.this_week_posts
  from public.cooking_streak_for(auth.uid(), p_tz, now()) s
  where auth.uid() is not null
    and coalesce((select c.value = 'true'::jsonb from public.app_config c where c.key = 'streaks.enabled'), false);
$$;

revoke all on function public.my_cooking_streak(text) from public, anon;
grant execute on function public.my_cooking_streak(text) to authenticated;
