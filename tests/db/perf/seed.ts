/**
 * Synthetic data for Discover performance work. No production data: every
 * row is generated here. Sizes default to ~10× today's production (2026-11:
 * 52 profiles, 173 posts) and can be raised with PERF_USERS / PERF_POSTS.
 *
 * Shape: 10% private accounts, 10% followers-only posts, 3% blocks,
 * 1–3 photos, 1–3 classifications and 0–3 tags per post, ~8 likes and
 * ~6 follows per person, a few co-created posts with evaluations.
 */
import type { TestDb } from '../harness';

export interface PerfSeed {
  users: string[];
  /** A typical viewer: follows people, has a block, isn't private. */
  viewer: string;
  posts: number;
}

export async function seedPerf(
  db: TestDb,
  users = Number(process.env.PERF_USERS ?? 500),
  posts = Number(process.env.PERF_POSTS ?? 2000),
  blockRate = 0.03,
): Promise<PerfSeed> {
  // Ids come from md5 and per-row choices from hashtext, so runs are
  // repeatable; random() only sets a few proportions.
  await db.admin(`select setseed(0.42)`);
  await db.admin(
    `insert into auth.users (id, email)
     select md5('perf' || g)::uuid, 'perf' || g || '@example.test' from generate_series(1, $1) g`,
    [users],
  );
  await db.admin(
    `insert into public.profiles (id, username, display_name, is_private, created_at)
     select u.id, 'perf' || row_number() over (order by u.email), 'Perf ' || row_number() over (order by u.email),
            random() < 0.10, now() - (random() * interval '120 days')
     from auth.users u where u.email like 'perf%'`,
  );
  const ids = (
    await db.admin<{ id: string }>(
      `select id from public.profiles where username like 'perf%' order by username`,
    )
  ).map((r) => r.id);

  if (ids.length !== users) throw new Error(`seeded ${ids.length} profiles, expected ${users}`);
  await db.admin(
    `with u as (select array_agg(id order by id) a from public.profiles where username like 'perf%'),
          prim as (select array_agg(id order by sort_order) a from public.categories where kind = 'primary' and is_active)
     insert into public.posts (author_id, title, primary_category_id, rating, visibility, status, review,
                               like_count, is_budget, made_on, published_at, created_at)
     select u.a[1 + abs(hashtext('author' || g)) % $2],
            'Perf dish ' || g,
            prim.a[1 + abs(hashtext('primary' || g)) % array_length(prim.a, 1)],
            round((random() * 10)::numeric, 1),
            case when random() < 0.10 then 'followers' when random() < 0.05 then 'private' else 'public' end,
            case when random() < 0.05 then 'draft' when random() < 0.01 then 'removed' else 'published' end,
            'A synthetic review',
            0,
            random() < 0.15,
            (now() - (random() * interval '90 days'))::date,
            now() - (random() * interval '90 days'),
            now() - (random() * interval '90 days')
     from generate_series(1, $1) g, u, prim`,
    [posts, users],
  );

  await db.admin(
    `insert into public.post_images (post_id, storage_path, thumb_path, width, height, position)
     select p.id, p.author_id || '/' || p.id || '/' || i || '.jpg', p.author_id || '/' || p.id || '/' || i || '_t.jpg',
            1440, 1800, i
     from public.posts p cross join lateral generate_series(0, abs(hashtext(p.id::text)) % 3) i
     where p.title like 'Perf dish %'`,
  );
  await db.admin(
    `insert into public.post_categories (post_id, category_id, position)
     select p.id, c.id, row_number() over (partition by p.id order by random())
     from public.posts p
     cross join lateral (
       select id from public.categories
       where kind in ('cuisine', 'dish_type') and is_active and not is_custom and p.id is not null
       order by md5(p.id::text || id::text) limit 1 + abs(hashtext(p.id::text || 'c')) % 3
     ) c
     where p.title like 'Perf dish %'
     on conflict do nothing`,
  );
  await db.admin(
    `insert into public.post_categories (post_id, category_id, position)
     select p.id, c.id, 10
     from public.posts p
     cross join lateral (
       select id from public.categories
       where kind = 'subcategory' and parent_id = p.primary_category_id and is_active and not is_custom
       order by md5(p.id::text || id::text) limit 1
     ) c
     where p.title like 'Perf dish %' and abs(hashtext(p.id::text || 's')) % 2 = 0
     on conflict do nothing`,
  );
  await db.admin(
    `insert into public.tags (slug, name)
     select 'perftag' || g, 'perftag' || g from generate_series(1, 60) g on conflict do nothing`,
  );
  await db.admin(
    `insert into public.post_tags (post_id, tag_id)
     select p.id, t.id from public.posts p
     cross join lateral (
       select id from public.tags where slug like 'perftag%' and p.id is not null
       order by md5(p.id::text || id::text) limit abs(hashtext(p.id::text || 't')) % 4
     ) t
     where p.title like 'Perf dish %'
     on conflict do nothing`,
  );
  await db.admin(
    `insert into public.follows (follower_id, following_id)
     select a.id, b.id from public.profiles a
     cross join lateral (
       select id from public.profiles where username like 'perf%' and id <> a.id
       order by random() limit 3 + floor(random() * 7)::int
     ) b
     where a.username like 'perf%'
     on conflict do nothing`,
  );
  await db.admin(
    `insert into public.user_blocks (blocker_id, blocked_id)
     select a.id, b.id from public.profiles a
     cross join lateral (
       select id from public.profiles where username like 'perf%' and id <> a.id order by random() limit 1
     ) b
     where a.username like 'perf%' and random() < $1
     on conflict do nothing`,
    [blockRate],
  );
  // Production has the rollout flag at 'all' (2026-11); match it locally.
  await db.admin(`update public.app_config set value = '"all"' where key = 'anonymous_takes.mode'`);
  await db.admin(
    `insert into public.likes (user_id, post_id, anonymous)
     select u.id, p.id, random() < 0.05 from public.profiles u
     cross join lateral (
       select id from public.posts where title like 'Perf dish %' and visibility = 'public' and u.id is not null
       order by random() limit 4 + floor(random() * 9)::int
     ) p
     where u.username like 'perf%'
     on conflict do nothing`,
  );
  await db.admin(
    `update public.posts p set like_count = l.n
     from (select post_id, count(*) n from public.likes group by post_id) l where l.post_id = p.id`,
  );
  // A few co-created posts (accepted collaborators with their own evaluations).
  await db.admin(
    `with picked as (
       select p.id post_id, p.author_id, (select id from public.profiles where username like 'perf%' and id <> p.author_id
                                           and p.id is not null order by random() limit 1) collab
       from public.posts p where p.title like 'Perf dish %' and random() < 0.03
     )
     insert into public.post_collaborators (post_id, user_id, invited_by, status)
     select post_id, collab, author_id,
            (array['accepted','accepted','pending','declined','removed'])[1 + abs(hashtext(post_id::text)) % 5]
     from picked where collab is not null
     on conflict do nothing`,
  );
  await db.admin(
    `insert into public.post_evaluations (post_id, user_id, rating, review)
     select post_id, user_id, round((random() * 10)::numeric, 1), 'co-chef take'
     from public.post_collaborators where status = 'accepted'
     on conflict do nothing`,
  );
  // Saved posts, including ones the saver can't see (followers-only, private
  // accounts, blocked authors): they must add no taste signal.
  await db.admin(
    `insert into public.saved_posts (user_id, post_id)
     select u.id, p.id from public.profiles u
     cross join lateral (
       select id from public.posts where title like 'Perf dish %' and status = 'published' and u.id is not null
       order by md5(u.id::text || id::text) limit 5
     ) p
     where u.username like 'perf%'
     on conflict do nothing`,
  );
  // A retired cuisine still on old posts (offered nowhere, kept for history).
  await db.admin(
    `update public.categories set is_active = false
     where id = (select pc.category_id from public.post_categories pc
                 join public.categories c on c.id = pc.category_id and c.kind = 'cuisine'
                 group by pc.category_id order by count(*) desc, pc.category_id limit 1)`,
  );
  await db.admin('analyze');

  // A typical viewer: a public account that follows several people.
  const [viewer] = await db.admin<{ id: string }>(
    `select p.id from public.profiles p
     where p.username like 'perf%' and not p.is_private
     order by (select count(*) from public.follows f where f.follower_id = p.id) desc limit 1`,
  );
  return { users: ids, viewer: viewer!.id, posts };
}
