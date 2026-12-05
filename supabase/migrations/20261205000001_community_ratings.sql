-- Phase D: community ratings ("Rate the look").
--
-- Other people can give a published creation a 0–10 score for how it looks.
-- It is kept apart from the creator's own rating (posts.rating) and from
-- co-creators' ratings (post_evaluations), which are never read or changed
-- here. Photo viewers can't taste the food, so every community rating is a
-- "look" rating; a self-reported "tasted it" rating, if ever added, gets its
-- own column and its own totals rather than being mixed into this average.
--
-- Additive only: two new tables (closed to clients), three RPCs, two config
-- rows, one block trigger, a wider notification type list, and push text for
-- the new type. 1.0/1.1 apps never call any of it.
--
-- Switches (app_config, any value other than true = off):
--   community_ratings.enabled         default on:  the feature itself.
--   community_ratings.notify_enabled  default on:  notifying the creator.
-- Rating notifications never name the rater ("A chef rated the look of your
-- …"): with a named rater, comparing the average before and after would
-- reveal that person's score. 1.0/1.1 apps already skip author-less
-- notifications they can't place, so they simply don't list these.

insert into public.app_config (key, value) values
  ('community_ratings.enabled', 'true'),
  ('community_ratings.notify_enabled', 'true')
on conflict (key) do nothing;

create function public.config_flag(p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select value = 'true'::jsonb from public.app_config where key = p_key), false);
$$;

revoke all on function public.config_flag(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
-- One row per (post, rater): the primary key is what makes a second rating
-- impossible. Changing a rating updates the row.
create table public.community_ratings (
  post_id    uuid not null references public.posts (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  rating     numeric(3, 1) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (post_id, user_id),
  constraint community_ratings_range check (rating between 0 and 10)
);

-- "Everything I rated" (account tools, block cleanup).
create index community_ratings_user_idx on public.community_ratings (user_id);

-- Running totals, kept by trigger, so an average never needs a scan of the
-- ratings. sum is exact: every rating has one decimal place.
create table public.community_rating_totals (
  post_id      uuid primary key references public.posts (id) on delete cascade,
  rating_count integer not null default 0,
  rating_sum   numeric(12, 1) not null default 0,
  constraint community_rating_totals_nonneg check (rating_count >= 0 and rating_sum >= 0)
);

alter table public.community_ratings enable row level security;
alter table public.community_rating_totals enable row level security;
-- No policies and no grants: clients only use the functions below, so who
-- rated what is never readable, by the creator or anyone else.
revoke all on public.community_ratings from anon, authenticated;
revoke all on public.community_rating_totals from anon, authenticated;

create function public.community_ratings_totals()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- Atomic upsert: concurrent first ratings of one post can't lose a count.
    insert into public.community_rating_totals as t (post_id, rating_count, rating_sum)
    values (new.post_id, 1, new.rating)
    on conflict (post_id) do update
      set rating_count = t.rating_count + 1, rating_sum = t.rating_sum + excluded.rating_sum;
  elsif tg_op = 'UPDATE' then
    if new.rating <> old.rating then
      update public.community_rating_totals
      set rating_sum = rating_sum + new.rating - old.rating
      where post_id = new.post_id;
    end if;
  else
    -- Update only: when the post itself is being deleted its totals row is
    -- already gone, and re-creating it would fail the foreign key.
    update public.community_rating_totals
    set rating_count = rating_count - 1, rating_sum = rating_sum - old.rating
    where post_id = old.post_id;
  end if;
  return null;
end;
$$;

create trigger community_ratings_totals
  after insert or update or delete on public.community_ratings
  for each row execute function public.community_ratings_totals();

revoke all on function public.community_ratings_totals() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Who may rate
-- ---------------------------------------------------------------------------
-- The caller may rate this post: the feature is on, they aren't suspended,
-- the post is published and visible to them by the creator's ordinary rules
-- (blocks, private accounts, followers-only), and they aren't the creator or
-- a co-creator (invited or accepted), who already give their own rating.
create function public.can_community_rate(p_post uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and public.config_flag('community_ratings.enabled')
    and not public.is_suspended()
    and exists (
      select 1 from public.posts p
      where p.id = p_post
        and p.status = 'published'
        and p.author_id <> auth.uid()
        and public.can_view_post(p.author_id, p.visibility, p.status)
    )
    and not exists (
      select 1 from public.post_collaborators c
      where c.post_id = p_post and c.user_id = auth.uid() and c.status in ('pending', 'accepted')
    );
$$;

revoke all on function public.can_community_rate(uuid) from public, anon;
grant execute on function public.can_community_rate(uuid) to authenticated;

-- An average is shown only from this many ratings; below it, just the count,
-- so one or two people's scores aren't presented as the community's view
-- (and a single rating can't be read off the "average").
create function public.community_rating_min_count()
returns integer
language sql
immutable
set search_path = ''
as $$ select 3 $$;

revoke all on function public.community_rating_min_count() from public, anon;
grant execute on function public.community_rating_min_count() to authenticated;

-- ---------------------------------------------------------------------------
-- Reading: one call per post screen
-- ---------------------------------------------------------------------------
-- No row when the feature is off or the caller can't see the post.
create function public.community_rating_summary(p_post uuid)
returns table (rating_count integer, average numeric, my_rating numeric, can_rate boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce(t.rating_count, 0),
    case when coalesce(t.rating_count, 0) >= public.community_rating_min_count()
      then round(t.rating_sum / t.rating_count, 1) end,
    (select r.rating from public.community_ratings r where r.post_id = p.id and r.user_id = auth.uid()),
    public.can_community_rate(p.id)
  from public.posts p
  left join public.community_rating_totals t on t.post_id = p.id
  where p.id = p_post
    and auth.uid() is not null
    and public.config_flag('community_ratings.enabled')
    and (
      public.can_view_post(p.author_id, p.visibility, p.status)
      or (p.status = 'published'
          and public.collaboration_status(p.id, auth.uid()) in ('pending', 'accepted'))
    );
$$;

revoke all on function public.community_rating_summary(uuid) from public, anon;
grant execute on function public.community_rating_summary(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Writing
-- ---------------------------------------------------------------------------
-- Rates or re-rates (to one decimal place). Same call for both, so a double
-- tap or a retry can never create a second rating.
create function public.rate_post(p_post uuid, p_rating numeric)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rating numeric := round(p_rating, 1);
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_rating is null or v_rating < 0 or v_rating > 10 then
    raise exception 'rating must be between 0 and 10' using errcode = '22023';
  end if;
  if not public.can_community_rate(p_post) then
    raise exception 'you can''t rate this post' using errcode = '42501';
  end if;
  insert into public.community_ratings (post_id, user_id, rating)
  values (p_post, auth.uid(), v_rating)
  on conflict (post_id, user_id) do update
    set rating = excluded.rating, updated_at = now()
    where public.community_ratings.rating <> excluded.rating;
end;
$$;

-- Removes the caller's rating. Allowed even if they could no longer rate
-- (blocked, post now private), so nobody is stuck with a rating.
create function public.unrate_post(p_post uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  delete from public.community_ratings where post_id = p_post and user_id = auth.uid();
end;
$$;

revoke all on function public.rate_post(uuid, numeric) from public, anon;
revoke all on function public.unrate_post(uuid) from public, anon;
grant execute on function public.rate_post(uuid, numeric) to authenticated;
grant execute on function public.unrate_post(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Blocks: a block removes both people's ratings of each other's posts, so a
-- blocked person's score doesn't stay in the creator's average.
-- ---------------------------------------------------------------------------
create function public.community_ratings_after_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.community_ratings r
  using public.posts p
  where p.id = r.post_id
    and ((r.user_id = new.blocker_id and p.author_id = new.blocked_id)
      or (r.user_id = new.blocked_id and p.author_id = new.blocker_id));
  return null;
end;
$$;

create trigger community_ratings_after_block
  after insert on public.user_blocks
  for each row execute function public.community_ratings_after_block();

revoke all on function public.community_ratings_after_block() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Co-creators: someone invited onto a post (pending or accepted) rates it as
-- a co-creator, so a community rating they gave earlier is removed rather
-- than counted twice.
-- ---------------------------------------------------------------------------
create function public.community_ratings_after_collab()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('pending', 'accepted') then
    delete from public.community_ratings where post_id = new.post_id and user_id = new.user_id;
  end if;
  return null;
end;
$$;

create trigger community_ratings_after_collab
  after insert or update of status on public.post_collaborators
  for each row execute function public.community_ratings_after_collab();

revoke all on function public.community_ratings_after_collab() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Notifications (only while community_ratings.notify_enabled is true)
-- ---------------------------------------------------------------------------
-- One anonymous notification per post for its creator (actor_id null, so it
-- never says who rated, and never the score). While it's unread, more ratings
-- only move it to the top (an update, so no extra push). Within an hour of
-- the last one, nothing new is sent even if it was read, so rate/unrate loops
-- can't produce a stream of pushes. Removing a rating doesn't withdraw it.
alter table public.notifications drop constraint notifications_type;
alter table public.notifications add constraint notifications_type check (type in (
  'follow', 'follow_request', 'follow_accepted', 'post_like', 'comment', 'comment_reply', 'comment_like',
  'collab_invite', 'collab_accepted', 'comment_mention', 'community_rating'
));

create function public.community_ratings_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_author uuid;
begin
  if not public.config_flag('community_ratings.notify_enabled') then
    return null;
  end if;
  select author_id into v_author from public.posts where id = new.post_id;
  if v_author is null or v_author = new.user_id or public.is_blocked_between(v_author, new.user_id) then
    return null;
  end if;
  -- Two first ratings at the same moment must not both insert (two pushes).
  perform pg_advisory_xact_lock(hashtext('community_rating:' || new.post_id::text));
  update public.notifications n
  set created_at = now()
  where n.recipient_id = v_author and n.type = 'community_rating'
    and n.post_id = new.post_id and n.read_at is null;
  if found then
    return null;
  end if;
  if exists (
    select 1 from public.notifications n
    where n.recipient_id = v_author and n.type = 'community_rating'
      and n.post_id = new.post_id and n.created_at > now() - interval '1 hour'
  ) then
    return null;
  end if;
  delete from public.notifications n
  where n.recipient_id = v_author and n.type = 'community_rating' and n.post_id = new.post_id;
  insert into public.notifications (recipient_id, actor_id, type, post_id)
  values (v_author, null, 'community_rating', new.post_id);
  return null;
end;
$$;

create trigger community_ratings_notify
  after insert on public.community_ratings
  for each row execute function public.community_ratings_notify();

revoke all on function public.community_ratings_notify() from public, anon, authenticated;

-- Push: rating notifications follow the "likes" switch in notification
-- settings (both are reactions to a post). Otherwise unchanged.
create or replace function public.push_wanted(p_user uuid, p_type text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case
      when p_type in ('follow', 'follow_request', 'follow_accepted') then np.follows
      when p_type in ('post_like', 'comment_like', 'community_rating') then np.likes
      when p_type = 'comment_mention' then np.mentions
      else np.comments
    end
    from public.notification_preferences np where np.user_id = p_user
  ), true);
$$;

-- Same as 20261108000001_anonymous_likes plus community_rating, which is
-- always anonymous ("A chef", like an anonymous like).
create or replace function public.push_message(p_notification public.notifications)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor text;
  v_title text;
  v_text text;
begin
  if p_notification.actor_id is null then
    if p_notification.type in ('post_like', 'comment_like', 'community_rating') then
      v_actor := 'A chef';
    else
      select public.anonymous_name(c.anon_number) into v_actor from public.comments c where c.id = p_notification.comment_id;
    end if;
  else
    select username into v_actor from public.profiles where id = p_notification.actor_id;
  end if;
  select title into v_title from public.posts where id = p_notification.post_id;
  v_text := case p_notification.type
    when 'follow' then 'started following you'
    when 'follow_request' then 'asked to follow you'
    when 'follow_accepted' then 'accepted your follow request'
    when 'post_like' then 'liked your ' || coalesce(v_title, 'post')
    when 'comment' then 'commented on ' || coalesce(v_title, 'your post')
    when 'comment_reply' then 'replied to you on ' || coalesce(v_title, 'a post')
    when 'comment_like' then 'liked your comment on ' || coalesce(v_title, 'a post')
    when 'collab_invite' then 'invited you to co-post ' || coalesce(v_title, 'a creation')
    when 'collab_accepted' then 'is now co-creator of ' || coalesce(v_title, 'your creation')
    when 'comment_mention' then 'mentioned you in a comment on ' || coalesce(v_title, 'a post')
    when 'community_rating' then 'rated the look of your ' || coalesce(v_title, 'creation')
  end;
  return jsonb_build_object(
    'title', 'Cheffy',
    'body', coalesce(v_actor, 'Someone') || ' ' || v_text,
    'sound', 'default',
    'data', jsonb_strip_nulls(jsonb_build_object(
      'notificationId', p_notification.id,
      'commentId', p_notification.comment_id,
      'path', case when p_notification.post_id is not null
        then '/post/' || p_notification.post_id
        when p_notification.actor_id is not null
        then '/user/' || p_notification.actor_id end
    ))
  );
end;
$$;
