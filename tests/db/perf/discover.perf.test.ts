/**
 * Discover performance measurements (PGlite, synthetic data, RLS on).
 * Skipped unless PERF=1:
 *   PERF=1 NODE_OPTIONS=--experimental-vm-modules npx jest --selectProjects db tests/db/perf
 *
 * PGlite is single-process WASM, so absolute times are slower than the real
 * server; compare runs against each other, and use the function-call counts
 * (how many times the visibility checks run) as the database-work measure.
 */
import { TestDb } from '../harness';
import { DISCOVER_CASES, postgrestShape } from './queries';
import { seedPerf, type PerfSeed } from './seed';

const MIGRATION = '20261128000001_discover_performance.sql';

const run = process.env.PERF ? describe : describe.skip;

run('Discover performance (synthetic data)', () => {
  let db: TestDb;
  let seed: PerfSeed;

  beforeAll(async () => {
    db = await TestDb.create({ before: MIGRATION });
    seed = await seedPerf(db);
    await db.admin(`set track_functions = 'all'`);
  }, 600_000);

  afterAll(async () => {
    await db?.close();
  });

  const timed = async (sql: string, reps = 5) => {
    await db.query(seed.viewer, sql); // warm up
    const times: number[] = [];
    let rows = 0;
    for (let i = 0; i < reps; i += 1) {
      const t = performance.now();
      rows = (await db.query(seed.viewer, sql)).length;
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    return { median: times[Math.floor(reps / 2)]!, rows };
  };

  const calls = async (sql: string) => {
    await db.admin('select pg_stat_reset()');
    await db.query(seed.viewer, sql);
    await db.admin('select pg_stat_force_next_flush()');
    const rows = await db.admin<{ funcname: string; calls: string }>(
      `select funcname, calls from pg_stat_user_functions
       where funcname in ('can_view_post','can_view_content_of','is_blocked_between','is_private_account',
                          'is_following','collaboration_status','has_blocked')`,
    );
    return Object.fromEntries(rows.map((r) => [r.funcname, Number(r.calls)]));
  };

  const measureAll = async (label: string) => {
    const report: string[] = [`--- ${label}`];
    const cases: [string, string][] = [
      ...DISCOVER_CASES.map(
        (c) => [c.name, postgrestShape(`public.discover_posts(${c.args})`)] as [string, string],
      ),
      ['taste_topics', 'select * from public.taste_topics(12)'],
      ['taste_posts', 'select * from public.taste_posts(10, 0)'],
      ['trending_taxonomy', 'select * from public.trending_taxonomy()'],
      // The feed and profiles also lean on the posts policy (can_view_post).
      [
        'posts (RLS) 50',
        postgrestShape(
          `(select * from public.posts where status = 'published' order by published_at desc limit 50)`,
        ),
      ],
    ];
    for (const [name, sql] of cases) {
      const t = await timed(sql);
      const n = await calls(sql);
      const total = Object.values(n).reduce((a, b) => a + b, 0);
      report.push(
        `${name.padEnd(18)} ${t.median.toFixed(1).padStart(7)} ms  rows=${String(t.rows).padStart(2)}  can_view_post=${n.can_view_post ?? 0}  all helper calls=${total}`,
      );
    }
    return report.join('\n');
  };

  it('measures Discover before and after the migration', async () => {
    const counts = await db.admin(
      `select (select count(*) from public.profiles) users, (select count(*) from public.posts) posts,
              (select count(*) from public.post_images) images, (select count(*) from public.post_tags) tags,
              (select count(*) from public.post_categories) categories, (select count(*) from public.likes) likes,
              (select count(*) from public.follows) follows, (select count(*) from public.user_blocks) blocks`,
    );
    const beforeReport = await measureAll('before');
    await db.applyMigration(MIGRATION);
    await db.admin('analyze');
    const afterReport = await measureAll('after');
    // stdout, not console.log: this is the script's output, not debugging.
    process.stdout.write([`data: ${JSON.stringify(counts[0])}`, beforeReport, afterReport].join('\n') + '\n');
  }, 600_000);
});
