-- Discover performance: decide post visibility once per query, not once per row.
--
-- Measured (PGlite, 500 people / 2,000 posts, RLS on; DATABASE_RELIABILITY_REPORT.md):
-- one trending_taxonomy call ran can_view_post 38,773 times, taste_topics
-- 24,933, a Discover row 5,110, and every can_view_post call made four more
-- function calls (can_view_content_of → is_blocked_between, is_private_account,
-- is_following) plus collaboration_status. Child tables re-check the parent
-- post's visibility for every embedded row.
--
-- What changes (visibility rules are unchanged; tests compare old and new for
-- every viewer and post):
--   1. can_view_post, can_view_content_of and collaboration_status do their
--      lookups directly instead of calling other functions. Every RLS check
--      that uses them (posts and everything that hangs off a post) gets cheaper.
--   2. visible_posts(viewer): the same rule as the posts select policy, written
--      as joins the planner can inline. Only used inside the functions below;
--      clients can't call it.
--   3. discover_posts, taste_topics, taste_posts and trending_taxonomy run as
--      the owner and read posts through visible_posts, so one query decides
--      visibility for all candidate posts at once. Same arguments, same results.
--
-- Rollback: supabase/rollback/20261128000001_discover_performance.down.sql
-- restores the previous definitions (see the deployment checklist).

-- ---------------------------------------------------------------------------
-- 1. Flatter visibility helpers (same answers)
-- ---------------------------------------------------------------------------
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
    when exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = p_author_id)
         or (b.blocker_id = p_author_id and b.blocked_id = auth.uid())
    ) then false
    -- Followers see public and followers-only posts, private account or not.
    when exists (
      select 1 from public.follows f where f.follower_id = auth.uid() and f.following_id = p_author_id
    ) then p_visibility in ('public', 'followers')
    -- Everyone else: public posts of public accounts only.
    when coalesce((select pr.is_private from public.profiles pr where pr.id = p_author_id), false) then false
    else p_visibility = 'public'
  end;
$$;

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
    when exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = p_owner)
         or (b.blocker_id = p_owner and b.blocked_id = auth.uid())
    ) then false
    when coalesce((select pr.is_private from public.profiles pr where pr.id = p_owner), false) then
      exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.following_id = p_owner)
    else true
  end;
$$;

-- Same answers as the plpgsql version (20261026000002): someone who is neither
-- the collaborator asked about nor the post's author gets null.
create or replace function public.collaboration_status(p_post uuid, p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when auth.uid() is not null
         and auth.uid() is distinct from p_user
         and not exists (select 1 from public.posts p where p.id = p_post and p.author_id = auth.uid())
      then null
    else (select c.status from public.post_collaborators c where c.post_id = p_post and c.user_id = p_user)
  end;
$$;

-- ---------------------------------------------------------------------------
-- 2. visible_posts: the posts select policy (posts_select_visible), as joins
-- ---------------------------------------------------------------------------
-- SQL, invoker, no SET clause, so the planner inlines it into the callers
-- below (which run as the owner, where RLS doesn't apply). Called by a client
-- it would run under RLS anyway, but it's not granted to clients at all.
create function public.visible_posts(p_viewer uuid)
returns setof public.posts
language sql
stable
as $$
  select p.*
  from public.posts p
  where p_viewer is not null
    and (
      p.author_id = p_viewer
      or (
        p.status = 'published'
        and (
          (
            p.visibility in ('public', 'followers')
            and not exists (
              select 1 from public.user_blocks b
              where (b.blocker_id = p_viewer and b.blocked_id = p.author_id)
                 or (b.blocker_id = p.author_id and b.blocked_id = p_viewer)
            )
            and (
              exists (select 1 from public.follows f where f.follower_id = p_viewer and f.following_id = p.author_id)
              or (
                p.visibility = 'public'
                and not coalesce((select pr.is_private from public.profiles pr where pr.id = p.author_id), false)
              )
            )
          )
          -- Co-Chefs (invited or accepted) see the post they're on.
          or exists (
            select 1 from public.post_collaborators c
            where c.post_id = p.id and c.user_id = p_viewer and c.status in ('pending', 'accepted')
          )
        )
      )
    );
$$;

revoke all on function public.visible_posts(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Discover functions: same signatures and results, visibility decided once
-- ---------------------------------------------------------------------------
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
security definer
set search_path = ''
as $$
  -- auth.uid() once (inlined, visible_posts would repeat it in every check).
  with me as materialized (select auth.uid() as id)
  select p.*
  from me, lateral public.visible_posts(me.id) p
  where p.status = 'published'
    and p.author_id <> me.id
    and (p_primary_id is null or p.primary_category_id = p_primary_id)
    and (p_category_id is null
         or p_category_id = p.meal_type_id
         or exists (select 1 from public.post_categories pc
                    where pc.post_id = p.id and pc.category_id = p_category_id))
    and (p_tag_id is null
         or exists (select 1 from public.post_tags pt where pt.post_id = p.id and pt.tag_id = p_tag_id))
    and (not p_following_only
         or exists (select 1 from public.follows f
                    where f.follower_id = me.id and f.following_id = p.author_id))
    and (p_since is null or p.published_at >= p_since)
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

create or replace function public.trending_taxonomy(
  p_since     timestamptz default now() - interval '60 days',
  p_min_posts integer default 2,
  p_limit     integer default 8
)
returns table (kind text, id uuid, slug text, name text, post_count bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (select auth.uid() as id),
  visible as (
    select p.id
    from me, lateral public.visible_posts(me.id) p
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

-- In the two taste functions every read of posts, post_tags, post_categories
-- and likes used to pass RLS, i.e. only visible posts counted. Here they all
-- go through the viewer's visible posts (`vis`), which is the same set.
create or replace function public.taste_topics(p_limit integer default 12)
returns table (kind text, id uuid, slug text, name text, post_count bigint, personal boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (select auth.uid() as id),
  vis as (
    select p.id, p.author_id, p.status, p.published_at, p.is_budget
    from me, lateral public.visible_posts(me.id) p
  ),
  signal_posts as (
    select v.id as post_id, 3 as w from vis v, me
    where v.author_id = me.id and v.status = 'published'
    union all
    select l.post_id, 2 from public.likes l join vis v on v.id = l.post_id, me where l.user_id = me.id
    union all
    select s.post_id, 2 from public.saved_posts s, me where s.user_id = me.id
  ),
  topic_posts as (
    select 'tag'::text as kind, pt.tag_id as id, pt.post_id
    from public.post_tags pt join vis v on v.id = pt.post_id
    union all
    select c.kind, c.id, pc.post_id
    from public.post_categories pc
    join vis v on v.id = pc.post_id
    join public.categories c on c.id = pc.category_id and c.kind in ('subcategory', 'cuisine') and c.is_active
  ),
  taste as (
    select tp.kind, tp.id, sum(sp.w)::integer as w
    from signal_posts sp
    join topic_posts tp on tp.post_id = sp.post_id
    group by tp.kind, tp.id
  ),
  pool as (
    select v.id, v.published_at, v.is_budget
    from vis v, me
    where v.status = 'published' and v.author_id <> me.id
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
            from signal_posts sp join vis v on v.id = sp.post_id
            where v.is_budget)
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

create or replace function public.taste_posts(p_limit integer default 10, p_offset integer default 0)
returns table (post_id uuid, score integer)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (select auth.uid() as id),
  vis as (
    select p.id, p.author_id, p.status, p.primary_category_id, p.rating, p.like_count, p.published_at
    from me, lateral public.visible_posts(me.id) p
  ),
  signal_posts as (
    select v.id as post_id, 3 as w from vis v, me
    where v.author_id = me.id and v.status = 'published'
    union all
    select l.post_id, 2 from public.likes l, me where l.user_id = me.id
    union all
    select s.post_id, 2 from public.saved_posts s, me where s.user_id = me.id
  ),
  -- A post's topics: its tags, subtypes and cuisines, and its main category.
  -- Looked up per post through the primary keys (post_tags, post_categories)
  -- rather than building one table of every post's topics.
  taste as materialized (
    select x.kind, x.id, sum(sp.w)::integer as w
    from signal_posts sp
    join vis v on v.id = sp.post_id
    cross join lateral (
      select 'tag'::text as kind, pt.tag_id as id from public.post_tags pt where pt.post_id = v.id
      union all
      select c.kind, c.id
      from public.post_categories pc
      join public.categories c on c.id = pc.category_id and c.kind in ('subcategory', 'cuisine')
      where pc.post_id = v.id
      union all
      select 'primary', v.primary_category_id
    ) x
    group by x.kind, x.id
  ),
  pool as (
    select v.id, v.author_id, v.primary_category_id, v.rating, v.like_count, v.published_at
    from vis v, me
    where v.status = 'published'
      and v.author_id <> me.id
      and v.published_at > now() - interval '365 days'
      and exists (select 1 from public.post_images i where i.post_id = v.id)
      and not exists (select 1 from public.likes l where l.user_id = me.id and l.post_id = v.id)
      and not exists (select 1 from public.saved_posts s where s.user_id = me.id and s.post_id = v.id)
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
    -- The main category counts for less than a specific tag or cuisine.
    left join lateral (
      select sum(case when x.kind = 'primary' then least(ta.w, 6) else least(ta.w, 12) end) as w
      from (
        select 'tag'::text as kind, pt.tag_id as id from public.post_tags pt where pt.post_id = pl.id
        union all
        select c.kind, c.id
        from public.post_categories pc
        join public.categories c on c.id = pc.category_id and c.kind in ('subcategory', 'cuisine')
        where pc.post_id = pl.id
        union all
        select 'primary', pl.primary_category_id
      ) x
      join taste ta on ta.kind = x.kind and ta.id = x.id
    ) o on true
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
