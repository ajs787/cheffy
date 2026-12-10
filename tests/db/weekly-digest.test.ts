import { expectDbError, TestDb, type TestUser } from './harness';

let db: TestDb;
let n = 0;

beforeAll(async () => {
  db = await TestDb.create();
}, 60_000);

afterAll(async () => {
  await db.close();
});

const user = async (name: string) => db.createUser(`${name}${++n}`);
const message = async (u: TestUser, now = new Date()) => {
  const [row] = await db.admin<{ m: { title: string; body: string; data: { type: string } } | null }>(
    'select public.weekly_digest_message($1, $2) as m',
    [u.id, now.toISOString()],
  );
  return row!.m;
};
const send = async (now = new Date()) => {
  const [row] = await db.admin<{ n: number }>('select public.send_weekly_digest($1) as n', [now.toISOString()]);
  return row!.n;
};
const sends = async (u: TestUser) =>
  db.admin<{ week: string }>('select week::text from public.weekly_digest_sends where user_id = $1', [u.id]);
let tokenSeq = 0;
const addToken = (u: TestUser) =>
  db.query(u.id, `select public.register_push_token($1, 'ios')`, [`ExponentPushToken[digest${++tokenSeq}]`]);
const DAY = 24 * 60 * 60 * 1000;

describe('weekly digest message', () => {
  it('names the latest poster and counts the others; nudges if you have not posted', async () => {
    const me = await user('me');
    const [a, b, c] = [await user('ann'), await user('bo'), await user('cy')];
    for (const f of [a!, b!, c!]) await db.follow(me.id, f.id);
    expect(await message(me)).toBeNull();

    await db.createPost(a!.id);
    expect((await message(me))!.body).toBe(`${a!.username} shared what they made this week. What did you make?`);

    await db.createPost(b!.id);
    expect((await message(me))!.body).toBe(
      `${b!.username} and 1 other friend shared what they made this week. What did you make?`,
    );

    await db.createPost(c!.id);
    await db.createPost(c!.id);
    const m = (await message(me))!;
    expect(m.body).toBe(`${c!.username} and 2 other friends shared what they made this week. What did you make?`);
    expect(m.title).toBe('Your week on Cheffy');
    expect(m.data).toEqual({ type: 'weekly_digest' });

    await db.createPost(me.id);
    expect((await message(me))!.body).toMatch(/See what’s cooking\.$/);
  });

  it('only counts the last 7 days', async () => {
    const me = await user('wme');
    const friend = await user('wfriend');
    await db.follow(me.id, friend.id);
    await db.createPost(friend.id);
    expect(await message(me, new Date(Date.now() + 6 * DAY))).not.toBeNull();
    expect(await message(me, new Date(Date.now() + 8 * DAY))).toBeNull();
    // Nor anything published after the moment it runs for.
    expect(await message(me, new Date(Date.now() - DAY))).toBeNull();
  });

  it('never counts people you do not follow, private or draft posts, removed posts, suspended or blocked people', async () => {
    const me = await user('pme');
    const stranger = await user('stranger');
    await db.createPost(stranger.id);
    const priv = await user('priv');
    await db.follow(me.id, priv.id);
    await db.createPost(priv.id, { visibility: 'private' });
    await db.createPost(priv.id, { status: 'draft' });
    const removed = await user('removed');
    await db.follow(me.id, removed.id);
    const removedPost = await db.createPost(removed.id);
    await db.admin(`update public.posts set status = 'removed', removed_at = now() where id = $1`, [removedPost]);
    const suspended = await user('susp');
    await db.follow(me.id, suspended.id);
    await db.createPost(suspended.id);
    await db.admin('update public.profiles set suspended_at = now() where id = $1', [suspended.id]);
    const blocker = await user('blocker');
    await db.follow(me.id, blocker.id);
    await db.createPost(blocker.id);
    await db.query(blocker.id, 'insert into public.user_blocks (blocker_id, blocked_id) values ($1, $2)', [
      blocker.id,
      me.id,
    ]);
    expect(await message(me)).toBeNull();

    // Followers-only posts do count for a follower.
    const close = await user('close');
    await db.follow(me.id, close.id);
    await db.createPost(close.id, { visibility: 'followers' });
    expect((await message(me))!.body).toMatch(new RegExp(`^${close.username} shared`));
  });
});

describe('blocks', () => {
  // Blocking already removes follows both ways; re-adding the row as admin
  // checks the digest's own block test, in each direction.
  it.each(['recipient blocks author', 'author blocks recipient'])('%s: not counted', async (direction) => {
    const me = await user('bme');
    const friend = await user('bfriend');
    await db.follow(me.id, friend.id);
    await db.createPost(friend.id);
    const [blocker, blocked] = direction === 'recipient blocks author' ? [me, friend] : [friend, me];
    await db.query(blocker.id, 'insert into public.user_blocks (blocker_id, blocked_id) values ($1, $2)', [
      blocker.id,
      blocked.id,
    ]);
    await db.admin('insert into public.follows (follower_id, following_id) values ($1, $2) on conflict do nothing', [
      me.id,
      friend.id,
    ]);
    expect(await message(me)).toBeNull();
  });
});

describe('sending', () => {
  it('goes once a week to people with push on, a token and something to say', async () => {
    const yes = await user('yes');
    const noToken = await user('notoken');
    const optedOut = await user('optout');
    const nothing = await user('nothing');
    const cook = await user('cook');
    await db.createPost(cook.id);
    for (const u of [yes, noToken, optedOut]) await db.follow(u.id, cook.id);
    for (const u of [yes, optedOut, nothing]) await addToken(u);
    await db.query(
      optedOut.id,
      'insert into public.notification_preferences (user_id, digest) values ($1, false)',
      [optedOut.id],
    );

    const monday = new Date();
    expect(await send(monday)).toBeGreaterThanOrEqual(1);
    expect(await sends(yes)).toHaveLength(1);
    expect(await sends(noToken)).toHaveLength(0);
    expect(await sends(optedOut)).toHaveLength(0);
    expect(await sends(nothing)).toHaveLength(0);

    // A second run in the same week sends nothing more.
    expect(await send(monday)).toBe(0);
    expect(await sends(yes)).toHaveLength(1);
  });

  it('skips suspended recipients and does nothing while switched off', async () => {
    const susp = await user('rsusp');
    const quiet = await user('rquiet');
    const cook = await user('rcook');
    await db.createPost(cook.id);
    for (const u of [susp, quiet]) {
      await db.follow(u.id, cook.id);
      await addToken(u);
    }
    await db.admin('update public.profiles set suspended_at = now() where id = $1', [susp.id]);
    await db.admin(`update public.app_config set value = 'false'::jsonb where key = 'weekly_digest.enabled'`);
    expect(await send()).toBe(0);
    expect(await sends(quiet)).toHaveLength(0);
    await db.admin(`update public.app_config set value = 'true'::jsonb where key = 'weekly_digest.enabled'`);
    expect(await send()).toBeGreaterThanOrEqual(1);
    expect(await sends(quiet)).toHaveLength(1);
    expect(await sends(susp)).toHaveLength(0);
  });

  it('no client can send, read the send log, or read anyone’s digest', async () => {
    const me = await user('cme');
    await expectDbError(db.query(me.id, 'select public.send_weekly_digest()'), /permission denied/);
    await expectDbError(
      db.query(me.id, 'select public.weekly_digest_message($1, now())', [me.id]),
      /permission denied/,
    );
    await expectDbError(db.query(me.id, 'select * from public.weekly_digest_sends'), /permission denied/);
    await expectDbError(db.query('', 'select public.send_weekly_digest()'), /permission denied/);
  });

  it('the preference is the caller’s own and defaults on', async () => {
    const me = await user('prefme');
    const other = await user('prefother');
    await db.query(me.id, 'insert into public.notification_preferences (user_id, digest) values ($1, false)', [me.id]);
    await db.query(me.id, 'update public.notification_preferences set digest = true where user_id = $1', [me.id]);
    const [row] = await db.query<{ digest: boolean }>(me.id, 'select digest from public.notification_preferences');
    expect(row!.digest).toBe(true);
    await expectDbError(
      db.query(me.id, 'insert into public.notification_preferences (user_id, digest) values ($1, false)', [other.id]),
    );
    const [fresh] = await db.admin<{ d: boolean }>(
      `select column_default = 'true' as d from information_schema.columns
       where table_name = 'notification_preferences' and column_name = 'digest'`,
    );
    expect(fresh!.d).toBe(true);
  });
});
