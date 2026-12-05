import { expectDbError, TestDb, type TestUser } from './harness';

let db: TestDb;

// Wednesday 9 Dec 2026, noon UTC. Its week (Monday start) began Mon 7 Dec.
const NOW = '2026-12-09T12:00:00Z';

let n = 0;
const user = (name: string) => db.createUser(`${name}${++n}`);

/** A published post at an exact time; made_on defaults to that day (UTC). */
async function postAt(
  author: TestUser,
  publishedAt: string,
  options: { madeOn?: string; visibility?: string; status?: string } = {},
): Promise<string> {
  const id = await db.createPost(author.id, { visibility: options.visibility ?? 'public' });
  // published_at is owned by a trigger; fixtures bypass it.
  await db.admin(`set session_replication_role = replica`);
  await db.admin(`update public.posts set published_at = $2, made_on = $3, status = $4 where id = $1`, [
    id,
    publishedAt,
    options.madeOn ?? publishedAt.slice(0, 10),
    options.status ?? 'published',
  ]);
  await db.admin(`set session_replication_role = origin`);
  return id;
}

const streak = async (u: TestUser, tz = 'UTC', now = NOW) =>
  (
    await db.admin<{ weeks: number; this_week_posts: number }>(
      'select weeks, this_week_posts from public.cooking_streak_for($1, $2, $3)',
      [u.id, tz, now],
    )
  )[0]!;

beforeAll(async () => {
  db = await TestDb.create();
}, 60_000);

afterAll(async () => {
  await db.close();
});

describe('weekly cooking streak', () => {
  it('no posts: no streak', async () => {
    expect(await streak(await user('none'))).toEqual({ weeks: 0, this_week_posts: 0 });
  });

  it('one week counts once, however many posts', async () => {
    const u = await user('one');
    await postAt(u, '2026-12-07T09:00:00Z');
    expect(await streak(u)).toEqual({ weeks: 1, this_week_posts: 1 });
    await postAt(u, '2026-12-08T09:00:00Z');
    await postAt(u, '2026-12-09T09:00:00Z');
    expect(await streak(u)).toEqual({ weeks: 1, this_week_posts: 3 });
  });

  it('consecutive weeks add up; a gap ends the run', async () => {
    const u = await user('run');
    await postAt(u, '2026-12-08T09:00:00Z'); // this week
    await postAt(u, '2026-12-03T09:00:00Z'); // last week
    await postAt(u, '2026-11-24T09:00:00Z'); // 2 weeks ago
    expect((await streak(u)).weeks).toBe(3);
    await postAt(u, '2026-11-10T09:00:00Z'); // 4 weeks ago, after a gap
    expect((await streak(u)).weeks).toBe(3);
  });

  it('a streak stays alive until the week ends, and is gone after an empty week', async () => {
    const u = await user('alive');
    await postAt(u, '2026-12-04T09:00:00Z'); // last week
    await postAt(u, '2026-11-25T09:00:00Z'); // 2 weeks ago
    expect(await streak(u)).toEqual({ weeks: 2, this_week_posts: 0 });
    // A week later, with nothing posted since: over.
    expect((await streak(u, 'UTC', '2026-12-16T12:00:00Z')).weeks).toBe(0);
  });

  it('week boundaries: Sunday 23:59 and Monday 00:00 are different weeks', async () => {
    const u = await user('edge');
    await postAt(u, '2026-12-06T23:59:00Z'); // Sunday, last week
    expect(await streak(u)).toEqual({ weeks: 1, this_week_posts: 0 });
    await postAt(u, '2026-12-07T00:00:00Z'); // Monday, this week
    expect(await streak(u)).toEqual({ weeks: 2, this_week_posts: 1 });
  });

  it('uses the phone time zone for weeks', async () => {
    const u = await user('tz');
    // 03:00 UTC Monday = 22:00 Sunday in New York. (made_on is the Monday, so
    // only the publish time's local date differs between the two zones.)
    await postAt(u, '2026-12-07T03:00:00Z');
    expect(await streak(u, 'UTC')).toEqual({ weeks: 1, this_week_posts: 1 });
    expect(await streak(u, 'America/New_York')).toEqual({ weeks: 1, this_week_posts: 0 });
  });

  it('daylight saving changes do not move a week boundary', async () => {
    const u = await user('dst');
    // US clocks fell back on Sun 1 Nov 2026. 23:30 that Sunday in New York
    // (EST) is 04:30 UTC Monday: it belongs to the week of 26 Oct.
    // made_on is the UTC date (Monday), so only the publish-time offset decides.
    await postAt(u, '2026-11-02T04:30:00Z');
    await postAt(u, '2026-11-03T15:00:00Z');
    const now = '2026-11-04T15:00:00Z';
    expect(await streak(u, 'America/New_York', now)).toEqual({ weeks: 2, this_week_posts: 1 });
    // The spring change (Sun 8 Mar 2026): 23:30 EDT = 03:30 UTC Monday.
    const v = await user('dst');
    await postAt(v, '2026-03-09T03:30:00Z');
    await postAt(v, '2026-03-10T15:00:00Z');
    expect(await streak(v, 'America/New_York', '2026-03-11T15:00:00Z')).toEqual({
      weeks: 2,
      this_week_posts: 1,
    });
  });

  it('an unknown time zone falls back to UTC', async () => {
    const u = await user('badtz');
    await postAt(u, '2026-12-07T03:00:00Z', { madeOn: '2026-12-06' });
    expect(await streak(u, 'Not/AZone')).toEqual(await streak(u, 'UTC'));
    expect(await streak(u, "'; drop table public.posts; --")).toEqual(await streak(u, 'UTC'));
    // POSIX zone specs parse in Postgres but aren't accepted (they'd fill the zone cache).
    expect(await streak(u, '<ABC>+5')).toEqual(await streak(u, 'UTC'));
    expect(await streak(u, 'XYZ-14')).toEqual(await streak(u, 'UTC'));
    // Real names with a third part or digits still work.
    expect(await streak(u, 'America/Argentina/Buenos_Aires')).toEqual({ weeks: 1, this_week_posts: 0 });
  });

  it('a late upload counts for the day it was made (within 2 days)', async () => {
    const u = await user('late');
    // Made Sunday (last week), published Tuesday: counts for last week.
    await postAt(u, '2026-12-08T10:00:00Z', { madeOn: '2026-12-06' });
    expect(await streak(u)).toEqual({ weeks: 1, this_week_posts: 0 });
    await postAt(u, '2026-11-30T10:00:00Z'); // and the week before that? no: that's last week too
    expect((await streak(u)).weeks).toBe(1);
  });

  it('made_on a day after the publish date (allowed by save_post) counts on the publish date', async () => {
    const u = await user('ahead');
    await postAt(u, '2026-12-06T22:00:00Z', { madeOn: '2026-12-07' }); // Sunday, made "Monday"
    expect(await streak(u)).toEqual({ weeks: 1, this_week_posts: 0 });
  });

  it('backdated diary entries count when published, so a streak cannot be filled in later', async () => {
    const u = await user('back');
    // Three entries for past weeks, all published today.
    await postAt(u, '2026-12-09T10:00:00Z', { madeOn: '2026-11-18' });
    await postAt(u, '2026-12-09T10:05:00Z', { madeOn: '2026-11-25' });
    await postAt(u, '2026-12-09T10:10:00Z', { madeOn: '2026-12-02' });
    expect(await streak(u)).toEqual({ weeks: 1, this_week_posts: 3 });
  });

  it('drafts, removed and deleted posts do not count; private ones do', async () => {
    const u = await user('kinds');
    await postAt(u, '2026-12-08T09:00:00Z', { status: 'draft' });
    const removed = await postAt(u, '2026-12-03T09:00:00Z');
    await db.admin(`update public.posts set status = 'removed', removed_at = now() where id = $1`, [removed]);
    expect((await streak(u)).weeks).toBe(0);
    await postAt(u, '2026-12-08T10:00:00Z', { visibility: 'private' });
    expect((await streak(u)).weeks).toBe(1);
    const older = await postAt(u, '2026-12-02T10:00:00Z', { visibility: 'followers' });
    expect((await streak(u)).weeks).toBe(2);
    await db.query(u.id, 'delete from public.posts where id = $1', [older]);
    expect((await streak(u)).weeks).toBe(1);
  });

  it('ignores posts dated after "now"', async () => {
    const u = await user('future');
    await postAt(u, '2026-12-10T09:00:00Z');
    expect(await streak(u)).toEqual({ weeks: 0, this_week_posts: 0 });
  });

  it('counts long streaks and walks only as far as the first gap', async () => {
    const u = await user('long');
    for (let w = 0; w < 30; w++) {
      const d = new Date(Date.parse('2026-12-08T09:00:00Z') - w * 7 * 86_400_000);
      await postAt(u, d.toISOString());
    }
    expect((await streak(u)).weeks).toBe(30);
  });
});

describe('my_cooking_streak', () => {
  it('returns the caller’s own streak', async () => {
    const me = await user('mine');
    const other = await user('theirs');
    await db.createPost(me.id);
    const [mine] = await db.query<{ weeks: number; this_week_posts: number }>(
      me.id,
      `select * from public.my_cooking_streak('UTC')`,
    );
    expect(mine).toEqual({ weeks: 1, this_week_posts: 1 });
    const [theirs] = await db.query<{ weeks: number }>(other.id, `select * from public.my_cooking_streak('UTC')`);
    expect(theirs!.weeks).toBe(0);
  });

  it('nothing signed out, nothing when switched off', async () => {
    const me = await user('off');
    expect(await db.query('', `select * from public.my_cooking_streak('UTC')`)).toEqual([]);
    await db.admin(`update public.app_config set value = 'false' where key = 'streaks.enabled'`);
    expect(await db.query(me.id, `select * from public.my_cooking_streak('UTC')`)).toEqual([]);
    await db.admin(`update public.app_config set value = 'true' where key = 'streaks.enabled'`);
    expect(await db.query(me.id, `select * from public.my_cooking_streak('UTC')`)).toHaveLength(1);
  });

  it('clients cannot ask about anyone else, and anon has no access', async () => {
    const me = await user('peek');
    const other = await user('peeked');
    await expectDbError(
      db.query(me.id, `select * from public.cooking_streak_for($1, 'UTC', now())`, [other.id]),
      /permission denied/,
    );
    const [grants] = await db.admin<Record<string, boolean>>(`
      select
        has_function_privilege('anon', 'public.my_cooking_streak(text)', 'execute') as mine,
        has_function_privilege('authenticated', 'public.cooking_streak_for(uuid, text, timestamptz)', 'execute') as any_user,
        has_function_privilege('authenticated', 'public.streak_day(date, timestamptz, text)', 'execute') as day
    `);
    expect(grants).toEqual({ mine: false, any_user: false, day: false });
  });
});
