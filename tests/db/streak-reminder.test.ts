import { expectDbError, TestDb, type TestUser } from './harness';

let db: TestDb;

// Thursday 10 Dec 2026, 18:00 UTC. This week began Mon 7 Dec; last week
// was 30 Nov–6 Dec; the one before 23–29 Nov.
const NOW = '2026-12-10T18:00:00Z';

let n = 0;
const user = (name: string) => db.createUser(`${name}${++n}`);

beforeAll(async () => {
  db = await TestDb.create();
}, 60_000);

afterAll(async () => {
  await db.close();
});

/** A published post at an exact time (made_on that day). */
async function postAt(author: TestUser, publishedAt: string): Promise<void> {
  const id = await db.createPost(author.id);
  // published_at is owned by a trigger; fixtures bypass it.
  await db.admin(`set session_replication_role = replica`);
  await db.admin(`update public.posts set published_at = $2, made_on = $3 where id = $1`, [
    id,
    publishedAt,
    publishedAt.slice(0, 10),
  ]);
  await db.admin(`set session_replication_role = origin`);
}

const message = async (u: TestUser, now = NOW) => {
  const [row] = await db.admin<{ m: { title: string; body: string; data: { type: string } } | null }>(
    'select public.streak_reminder_message($1, $2) as m',
    [u.id, now],
  );
  return row!.m;
};
const send = async (now = NOW) => {
  const [row] = await db.admin<{ n: number }>('select public.send_streak_reminders($1) as n', [now]);
  return row!.n;
};
const sends = (u: TestUser) =>
  db.admin<{ week: string }>('select week::text from public.streak_reminder_sends where user_id = $1', [u.id]);
let tokenSeq = 0;
const addToken = (u: TestUser) =>
  db.query(u.id, `select public.register_push_token($1, 'ios')`, [`ExponentPushToken[streak${++tokenSeq}]`]);
const setFlag = (key: string, on: boolean) =>
  db.admin(`update public.app_config set value = $2::jsonb where key = $1`, [key, on ? 'true' : 'false']);

/** Posts in the two weeks before this one: a 2-week streak at risk. */
async function twoWeekStreak(u: TestUser) {
  await postAt(u, '2026-11-25T12:00:00Z');
  await postAt(u, '2026-12-02T12:00:00Z');
}

describe('streak reminder message', () => {
  it('names the streak at risk when nothing is shared yet this week', async () => {
    const u = await user('risk');
    await twoWeekStreak(u);
    await postAt(u, '2026-11-18T12:00:00Z');
    const m = (await message(u))!;
    expect(m.title).toBe('Keep your streak going');
    expect(m.body).toBe('Your 3-week cooking streak ends Sunday. What are you making this week?');
    expect(m.data).toEqual({ type: 'streak_reminder' });
  });

  it('says nothing once they shared this week, or with a streak under 2 weeks', async () => {
    const done = await user('done');
    await twoWeekStreak(done);
    await postAt(done, '2026-12-08T09:00:00Z');
    expect(await message(done)).toBeNull();

    const one = await user('one');
    await postAt(one, '2026-12-02T12:00:00Z');
    expect(await message(one)).toBeNull();

    const gap = await user('gap');
    await postAt(gap, '2026-11-25T12:00:00Z');
    expect(await message(gap)).toBeNull();

    const none = await user('none');
    expect(await message(none)).toBeNull();
  });
});

describe('edges', () => {
  it('a dish made Sunday but shared Tuesday counts for last week (2-day grace)', async () => {
    const u = await user('grace');
    await postAt(u, '2026-11-25T12:00:00Z');
    const id = await db.createPost(u.id);
    await db.admin(`set session_replication_role = replica`);
    await db.admin(`update public.posts set published_at = '2026-12-08T10:00:00Z', made_on = '2026-12-06' where id = $1`, [id]);
    await db.admin(`set session_replication_role = origin`);
    expect((await message(u))!.body).toMatch(/^Your 2-week cooking streak/);
  });

  it('weeks split at Monday 00:00 UTC, and later posts are ignored', async () => {
    const u = await user('edge');
    await postAt(u, '2026-11-29T23:59:00Z');
    await postAt(u, '2026-12-06T23:59:00Z');
    expect((await message(u))!.body).toMatch(/^Your 2-week/);
    await postAt(u, '2026-12-11T09:00:00Z');
    expect(await message(u)).not.toBeNull();
    await postAt(u, '2026-12-07T00:00:00Z');
    expect(await message(u)).toBeNull();
  });
});

describe('sending', () => {
  it('counts people, not phones', async () => {
    const u = await user('twophones');
    await twoWeekStreak(u);
    await addToken(u);
    await addToken(u);
    const before = '2026-12-10T18:00:00Z';
    // Everyone else at risk this week was claimed by earlier runs or has no token yet.
    const [row] = await db.admin<{ n: number }>(
      `select count(*)::int as n from public.push_tokens where user_id = $1`,
      [u.id],
    );
    expect(row!.n).toBe(2);
    const sent = await send(before);
    expect(await sends(u)).toEqual([{ week: '2026-12-07' }]);
    expect(sent).toBe(1);
  });

  it('goes once a week to people with push, the recap switch on and a streak at risk', async () => {
    const yes = await user('syes');
    const noToken = await user('snotoken');
    const optedOut = await user('soptout');
    const safe = await user('ssafe');
    for (const u of [yes, noToken, optedOut, safe]) await twoWeekStreak(u);
    await postAt(safe, '2026-12-08T09:00:00Z');
    for (const u of [yes, optedOut, safe]) await addToken(u);
    await db.query(optedOut.id, 'insert into public.notification_preferences (user_id, digest) values ($1, false)', [
      optedOut.id,
    ]);

    expect(await send()).toBeGreaterThanOrEqual(1);
    expect(await sends(yes)).toEqual([{ week: '2026-12-07' }]);
    expect(await sends(noToken)).toHaveLength(0);
    expect(await sends(optedOut)).toHaveLength(0);
    expect(await sends(safe)).toHaveLength(0);

    expect(await send()).toBe(0);
    expect(await sends(yes)).toHaveLength(1);
  });

  it('skips suspended people, and does nothing while either switch is off', async () => {
    const susp = await user('rsusp');
    const quiet = await user('rquiet');
    for (const u of [susp, quiet]) {
      await twoWeekStreak(u);
      await addToken(u);
    }
    const later = '2026-12-17T18:00:00Z';
    // Checked a week later, so they post in the week of 7 Dec too.
    await postAt(quiet, '2026-12-09T12:00:00Z');
    await postAt(susp, '2026-12-09T12:00:00Z');
    await db.admin('update public.profiles set suspended_at = now() where id = $1', [susp.id]);

    await setFlag('streak_reminder.enabled', false);
    expect(await send(later)).toBe(0);
    await setFlag('streak_reminder.enabled', true);
    await setFlag('streaks.enabled', false);
    expect(await send(later)).toBe(0);
    await setFlag('streaks.enabled', true);
    expect(await sends(quiet)).toHaveLength(0);

    expect(await send(later)).toBeGreaterThanOrEqual(1);
    expect(await sends(quiet)).toEqual([{ week: '2026-12-14' }]);
    expect(await sends(susp)).toHaveLength(0);
  });

  it('no client can send, read the log, or read anyone’s reminder', async () => {
    const me = await user('cme');
    await expectDbError(db.query(me.id, 'select public.send_streak_reminders()'), /permission denied/);
    await expectDbError(
      db.query(me.id, 'select public.streak_reminder_message($1, now())', [me.id]),
      /permission denied/,
    );
    await expectDbError(db.query(me.id, 'select * from public.streak_reminder_sends'), /permission denied/);
    await expectDbError(db.query('', 'select public.send_streak_reminders()'), /permission denied/);
  });
});
