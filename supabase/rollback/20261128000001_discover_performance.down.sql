-- Rollback for 20261128000001_discover_performance.sql.
--
-- Restores the definitions those functions had before (copied verbatim from
-- the migrations named above each one) and drops visible_posts. Run it only
-- if the deployment checklist says to roll back, with the owner's approval:
--   npx supabase db query --linked --file supabase/rollback/20261128000001_discover_performance.down.sql
-- Not a migration: it lives outside supabase/migrations on purpose.

begin;

-- from 20261021000002_private_accounts.sql
create or replace function public.can_view_post(p_author_id uuid, p_visibility text, p_status text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when auth.uid() is null then false
    when p_author_id = auth.uid() then true
    when p_status <> 'published' then false
    when p_visibility = 'private' then false
    when not public.can_view_content_of(p_author_id) then false
    when p_visibility = 'public' then true
    when p_visibility = 'followers' then public.is_following(auth.uid(), p_author_id)
    else false
  end;
$$;

-- from 20261021000002_private_accounts.sql
create or replace function public.can_view_content_of(p_owner uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when auth.uid() is null then false
    when p_owner = auth.uid() then true
    when public.is_blocked_between(auth.uid(), p_owner) then false
    when public.is_private_account(p_owner) then public.is_following(auth.uid(), p_owner)
    else true
  end;
$$;

-- from 20261026000002_security_hardening.sql
create or replace function public.collaboration_status(p_post uuid, p_user uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is not null and v_uid is distinct from p_user
     and not exists (select 1 from public.posts p where p.id = p_post and p.author_id = v_uid) then
    return null;
  end if;
  return (select c.status from public.post_collaborators c where c.post_id = p_post and c.user_id = p_user);
end;
$$;

-- from 20261024000002_budget_eats.sql
create or replace function public.discover_posts(
  p_sort           text default 'recent',
  p_primary_id     uuid default null,
  p_category_id    uuid default null,
  p_tag_id         uuid default null,
  p_following_only boolean default false,
  p_since          timestamptz default null,
  p_before         timestamptz default null,
  p_before_id      uuid default null,
  p_offset         integer default 0,
  p_limit          integer default 20,
  p_budget         boolean default false,
  p_max_cost_cents integer default null
)
returns setof public.posts
language sql
stable
set search_path = ''
as $$
  select p.*
  from public.posts p
  where p.status = 'published'
    and p.author_id <> auth.uid()
    and (p_primary_id is null or p.primary_category_id = p_primary_id)
    and (p_category_id is null
         or p_category_id = p.meal_type_id
         or exists (select 1 from public.post_categories pc
                    where pc.post_id = p.id and pc.category_id = p_category_id))
    and (p_tag_id is null
         or exists (select 1 from public.post_tags pt where pt.post_id = p.id and pt.tag_id = p_tag_id))
    and (not p_following_only
         or exists (select 1 from public.follows f
                    where f.follower_id = auth.uid() and f.following_id = p.author_id))
    and (p_since is null or p.published_at >= p_since)
    -- Budget Eats: the tag, and for price filters the stored numeric cost
    -- (posts without an estimate are left out of priced views).
    and (not coalesce(p_budget, false) or p.is_budget)
    and (p_max_cost_cents is null
         or (p.is_budget and p.budget_cost_cents is not null and p.budget_cost_cents <= p_max_cost_cents))
    and (p_sort <> 'cheapest' or (p.is_budget and p.budget_cost_cents is not null))
    and (p_sort <> 'loved' or p.like_count > 0)
    and (p_sort <> 'recent' or p_before is null or (p.published_at, p.id) < (p_before, p_before_id))
  order by
    case when p_sort = 'cheapest' then p.budget_cost_cents end asc nulls last,
    case when p_sort = 'top' then p.rating end desc nulls last,
    case when p_sort = 'loved' then p.like_count end desc nulls last,
    p.published_at desc,
    p.id desc
  offset case when p_sort = 'recent' then 0 else greatest(coalesce(p_offset, 0), 0) end
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

-- from 20261021000001_multi_classification.sql
create or replace function public.trending_taxonomy(
  p_since     timestamptz default now() - interval '60 days',
  p_min_posts integer default 2,
  p_limit     integer default 8
)
returns table (kind text, id uuid, slug text, name text, post_count bigint)
language sql
stable
set search_path = ''
as $$
  with visible as (
    select p.id
    from public.posts p
    where p.status = 'published' and p.published_at >= p_since
  ),
  cats as (
    select c.kind, c.id, c.slug, c.name, count(*) as post_count
    from visible v
    join public.post_categories pc on pc.post_id = v.id
    join public.categories c on c.id = pc.category_id and c.kind in ('subcategory', 'cuisine')
    group by c.kind, c.id, c.slug, c.name
  ),
  tgs as (
    select 'tag'::text as kind, t.id, t.slug, t.name, count(*) as post_count
    from visible v
    join public.post_tags pt on pt.post_id = v.id
    join public.tags t on t.id = pt.tag_id
    group by t.id, t.slug, t.name
  )
  select * from (select * from cats union all select * from tgs) x
  where x.post_count >= p_min_posts
  order by x.post_count desc, x.name asc
  limit least(greatest(coalesce(p_limit, 8), 1), 30);
$$;

-- from 20261027000001_taste_discovery.sql
create or replace function public.taste_topics(p_limit integer default 12)
returns table (kind text, id uuid, slug text, name text, post_count bigint, personal boolean)
language sql
stable
set search_path = ''
as $$
  with me as (select auth.uid() as id),
  signal_posts as (
    select p.id as post_id, 3 as w from public.posts p, me
    where p.author_id = me.id and p.status = 'published'
    union all
    select l.post_id, 2 from public.likes l, me where l.user_id = me.id
    union all
    select s.post_id, 2 from public.saved_posts s, me where s.user_id = me.id
  ),
  topic_posts as (
    select 'tag'::text as kind, pt.tag_id as id, pt.post_id from public.post_tags pt
    union all
    select c.kind, c.id, pc.post_id
    from public.post_categories pc
    join public.categories c on c.id = pc.category_id and c.kind in ('subcategory', 'cuisine') and c.is_active
  ),
  taste as (
    select tp.kind, tp.id, sum(sp.w)::integer as w
    from signal_posts sp
    join topic_posts tp on tp.post_id = sp.post_id
    group by tp.kind, tp.id
  ),
  -- What there is to browse: other people's published posts the viewer can see.
  pool as (
    select p.id, p.published_at, p.is_budget
    from public.posts p, me
    where p.status = 'published' and p.author_id <> me.id
  ),
  counts as (
    select tp.kind, tp.id, count(*) as n, max(pl.published_at) as latest
    from pool pl
    join topic_posts tp on tp.post_id = pl.id
    group by tp.kind, tp.id
  ),
  topics as (
    select c.kind, c.id,
           coalesce(t.slug, k.slug) as slug,
           coalesce(t.name, k.name) as name,
           c.n, c.latest, coalesce(ta.w, 0) as w
    from counts c
    left join public.tags t on c.kind = 'tag' and t.id = c.id
    left join public.categories k on c.kind <> 'tag' and k.id = c.id
    left join taste ta on ta.kind = c.kind and ta.id = c.id
    union all
    select 'budget'::text, null::uuid, 'budget-eats'::text, 'Budget Eats'::text,
           (select count(*) from pool where is_budget),
           (select max(published_at) from pool where is_budget),
           (select coalesce(sum(sp.w), 0)::integer
            from signal_posts sp join public.posts p on p.id = sp.post_id
            where p.is_budget)
  ),
  scored as (
    select x.*,
           least(x.w, 12) * 4
           + least(x.n, 15)
           + case when x.latest > now() - interval '14 days' then 3 else 0 end
           + abs(hashtext(coalesce(x.id::text, x.kind) || current_date::text)) % 3 as score
    from topics x
    where x.n >= 2 and x.name is not null
  ),
  -- One chip per name: a "Korean" cuisine and a "korean" tag are the same idea.
  deduped as (
    select distinct on (lower(s.name)) s.*
    from scored s
    order by lower(s.name), s.score desc, s.kind
  )
  select d.kind, d.id, d.slug, d.name, d.n, d.w > 0
  from deduped d
  order by d.score desc, d.name
  limit least(greatest(coalesce(p_limit, 12), 1), 30);
$$;

-- from 20261027000001_taste_discovery.sql
create or replace function public.taste_posts(p_limit integer default 10, p_offset integer default 0)
returns table (post_id uuid, score integer)
language sql
stable
set search_path = ''
as $$
  with me as (select auth.uid() as id),
  signal_posts as (
    select p.id as post_id, 3 as w from public.posts p, me
    where p.author_id = me.id and p.status = 'published'
    union all
    select l.post_id, 2 from public.likes l, me where l.user_id = me.id
    union all
    select s.post_id, 2 from public.saved_posts s, me where s.user_id = me.id
  ),
  topic_posts as (
    select 'tag'::text as kind, pt.tag_id as id, pt.post_id from public.post_tags pt
    union all
    select c.kind, c.id, pc.post_id
    from public.post_categories pc
    join public.categories c on c.id = pc.category_id and c.kind in ('subcategory', 'cuisine')
    union all
    select 'primary', p.primary_category_id, p.id from public.posts p
  ),
  taste as (
    select tp.kind, tp.id, sum(sp.w)::integer as w
    from signal_posts sp
    join topic_posts tp on tp.post_id = sp.post_id
    group by tp.kind, tp.id
  ),
  pool as (
    select p.id, p.author_id, p.rating, p.like_count, p.published_at
    from public.posts p, me
    where p.status = 'published'
      and p.author_id <> me.id
      and p.published_at > now() - interval '365 days'
      and exists (select 1 from public.post_images i where i.post_id = p.id)
      and not exists (select 1 from public.likes l where l.user_id = me.id and l.post_id = p.id)
      and not exists (select 1 from public.saved_posts s where s.user_id = me.id and s.post_id = p.id)
  ),
  overlap as (
    -- The main category counts for less than a specific tag or cuisine.
    select tp.post_id,
           sum(case when tp.kind = 'primary' then least(ta.w, 6) else least(ta.w, 12) end) as w
    from topic_posts tp
    join taste ta on ta.kind = tp.kind and ta.id = tp.id
    where tp.post_id in (select id from pool)
    group by tp.post_id
  ),
  scored as (
    select pl.id, pl.author_id,
           (coalesce(o.w, 0) * 3
            + greatest(coalesce(pl.rating, 0) - 6, 0) * 2
            + least(pl.like_count, 10)
            + case when pl.published_at > now() - interval '14 days' then 4
                   when pl.published_at > now() - interval '60 days' then 2
                   else 0 end
            + abs(hashtext(pl.id::text || current_date::text)) % 4
           )::integer as score
    from pool pl
    left join overlap o on o.post_id = pl.id
  ),
  ranked as (
    select s.*, row_number() over (partition by s.author_id order by s.score desc, s.id) as nth
    from scored s
  )
  select r.id, r.score
  from ranked r
  -- Everyone's best two first, then the rest.
  order by (r.nth > 2), r.score desc, r.id
  offset greatest(coalesce(p_offset, 0), 0)
  limit least(greatest(coalesce(p_limit, 10), 1), 50);
$$;

drop function public.visible_posts(uuid);

commit;
