/**
 * 20261128000001_discover_performance must not change what anyone can see.
 *
 * Builds the database up to (not including) that migration, seeds synthetic
 * data with every visibility case (private accounts, followers-only and
 * private posts, drafts, removed posts, blocks both ways, pending / accepted /
 * declined / removed Co-Chefs), records what every viewer gets, applies the
 * migration, and checks every viewer gets exactly the same, in the same order.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { TestDb } from './harness';
import { seedPerf } from './perf/seed';
import { DISCOVER_CASES } from './perf/queries';

const MIGRATION = '20261128000001_discover_performance.sql';

type Snapshot = Record<string, unknown>;

let db: TestDb;
let users: string[];
let before: Map<string, Snapshot>;
let after: Map<string, Snapshot>;

const CHILD_TABLES = [
  'post_images',
  'post_tags',
  'post_categories',
  'post_collaborators',
  'post_evaluations',
];

async function snapshot(viewer: string): Promise<Snapshot> {
  const ids = async (sql: string) => (await db.query<{ k: string }>(viewer, sql)).map((r) => r.k);
  const snap: Snapshot = {
    posts: await ids(`select id::text k from public.posts order by id`),
    likes: await ids(`select user_id || ':' || post_id k from public.likes order by 1`),
  };
  for (const table of CHILD_TABLES) {
    snap[table] = await ids(
      `select post_id::text || ':' || row_number() over (order by ctid) k from public.${table} order by 1`,
    );
  }
  for (const c of DISCOVER_CASES) {
    snap[`discover ${c.name}`] = await ids(`select id::text k from public.discover_posts(${c.args})`);
  }
  snap['discover category'] = await ids(
    `select id::text k from public.discover_posts(p_sort => 'recent',
       p_category_id => (select id from public.categories where kind = 'cuisine' order by sort_order limit 1), p_limit => 20)`,
  );
  snap['discover tag'] = await ids(
    `select id::text k from public.discover_posts(p_sort => 'recent',
       p_tag_id => (select id from public.tags where slug = 'perftag1'), p_limit => 20)`,
  );
  snap.trending = await db.query(viewer, `select * from public.trending_taxonomy()`);
  snap.tasteTopics = await db.query(viewer, `select * from public.taste_topics(30)`);
  snap.tastePosts = await db.query(viewer, `select * from public.taste_posts(50, 0)`);
  snap.contentOf = await ids(
    `select p.id::text || '=' || public.can_view_content_of(p.id) k from public.profiles p order by p.id`,
  );
  snap.collab = await ids(
    `select c.post_id || ':' || c.user_id || '=' || coalesce(public.collaboration_status(c.post_id, c.user_id), 'null') k
     from (select post_id, user_id from public.post_collaborators) c order by 1`,
  );
  return snap;
}

beforeAll(async () => {
  db = await TestDb.create({ before: MIGRATION });
  // More blocks than usual, so blocked pairs have posts in every list.
  ({ users } = await seedPerf(db, 60, 400, 0.25));
  // Drafts and removed posts belong to someone: make sure some viewers own some.
  before = new Map();
  for (const u of users) before.set(u, await snapshot(u));
  await db.applyMigration(MIGRATION);
  after = new Map();
  for (const u of users) after.set(u, await snapshot(u));
}, 600_000);

afterAll(async () => {
  await db.close();
});

describe('discover performance migration', () => {
  it('seeds every visibility case', async () => {
    const [mix] = await db.admin<Record<string, string>>(
      `select
         (select count(*) from public.profiles where is_private) private_accounts,
         (select count(*) from public.posts where visibility = 'followers') followers_only,
         (select count(*) from public.posts where visibility = 'private') private_posts,
         (select count(*) from public.posts where status = 'draft') drafts,
         (select count(*) from public.posts where status = 'removed') removed,
         (select count(*) from public.user_blocks) blocks,
         (select count(distinct status) from public.post_collaborators) collab_statuses,
         (select count(*) from public.saved_posts) saved,
         (select count(*) from public.post_categories pc join public.categories c on c.id = pc.category_id
            where c.kind = 'subcategory') subcategories,
         (select count(*) from public.categories where kind = 'cuisine' and not is_active) retired`,
    );
    expect(Number(mix!.private_accounts)).toBeGreaterThan(0);
    expect(Number(mix!.followers_only)).toBeGreaterThan(0);
    expect(Number(mix!.private_posts)).toBeGreaterThan(0);
    expect(Number(mix!.drafts)).toBeGreaterThan(0);
    expect(Number(mix!.blocks)).toBeGreaterThan(0);
    expect(Number(mix!.collab_statuses)).toBeGreaterThan(1);
    expect(Number(mix!.removed)).toBeGreaterThan(0);
    expect(Number(mix!.saved)).toBeGreaterThan(0);
    expect(Number(mix!.subcategories)).toBeGreaterThan(0);
    expect(Number(mix!.retired)).toBeGreaterThan(0);
  });

  it('gives every viewer exactly the same posts, rows and Discover results', () => {
    const differences: string[] = [];
    for (const u of users) {
      const a = before.get(u)!;
      const b = after.get(u)!;
      for (const key of Object.keys(a)) {
        if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) differences.push(`${u} ${key}`);
      }
    }
    expect(differences).toEqual([]);
  });

  it('visible_posts(viewer) is exactly the set the posts policy lets that viewer read', async () => {
    const differences: string[] = [];
    for (const u of users) {
      const rls = after.get(u)!.posts as string[];
      const fast = (
        await db.admin<{ k: string }>(`select id::text k from public.visible_posts($1) order by id`, [u])
      ).map((r) => r.k);
      if (JSON.stringify(rls) !== JSON.stringify(fast)) differences.push(u);
    }
    expect(differences).toEqual([]);
  });

  it('returns non-trivial results (the comparison is meaningful)', () => {
    const sample = [...after.values()];
    const total = (key: string) => sample.reduce((n, s) => n + (s[key] as unknown[]).length, 0);
    expect(total('posts')).toBeGreaterThan(1000);
    expect(total('discover top 30d')).toBeGreaterThan(100);
    expect(total('discover recent friends')).toBeGreaterThan(0);
    expect(total('tasteTopics')).toBeGreaterThan(0);
    expect(total('tastePosts')).toBeGreaterThan(0);
    expect(total('trending')).toBeGreaterThan(0);
  });

  it('keeps visible_posts away from clients', async () => {
    await expect(db.query(users[0]!, 'select * from public.visible_posts($1)', [users[1]])).rejects.toThrow(
      /permission denied/,
    );
  });

  it('shows nothing to a signed-out caller', async () => {
    const rows = await db.asUser('', async (tx) => {
      await tx.query(`select set_config('request.jwt.claim.sub', '', true)`);
      return (await tx.query(`select count(*)::int n from public.discover_posts(p_limit => 50)`)).rows;
    });
    expect(rows).toEqual([{ n: 0 }]);
  });

  it('rolls back cleanly to the previous results', async () => {
    await db.pg.exec(
      readFileSync(
        join(__dirname, '../../supabase/rollback/20261128000001_discover_performance.down.sql'),
        'utf8',
      ),
    );
    const differences: string[] = [];
    for (const u of users.slice(0, 15)) {
      const restored = await snapshot(u);
      const a = before.get(u)!;
      for (const key of Object.keys(a)) {
        if (JSON.stringify(a[key]) !== JSON.stringify(restored[key])) differences.push(`${u} ${key}`);
      }
    }
    expect(differences).toEqual([]);
    const [fn] = await db.admin<{ n: number }>(
      `select count(*)::int n from pg_proc where proname = 'visible_posts' and pronamespace = 'public'::regnamespace`,
    );
    expect(fn!.n).toBe(0);
  });
});
