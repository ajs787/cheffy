import { expectDbError, TestDb, type TestUser } from './harness';

let db: TestDb;

const code = async (user: TestUser) =>
  (await db.query<{ c: string }>(user.id, 'select public.my_invite_code() as c'))[0]!.c;
const redeem = (user: TestUser, c: string) => db.query(user.id, 'select public.redeem_invite_code($1)', [c]);
const inviter = async (user: TestUser) =>
  (await db.query<{ id: string | null }>(user.id, 'select public.my_inviter() as id'))[0]!.id;
const log = (user: TestUser, event: string, method: string | null = null) =>
  db.query(user.id, 'select public.log_growth_event($1, $2)', [event, method]);
const events = async (user: TestUser) =>
  db.admin<{ event: string; method: string | null }>(
    'select event, method from public.growth_events where user_id = $1 order by id',
    [user.id],
  );

beforeAll(async () => {
  db = await TestDb.create();
}, 60_000);

afterAll(async () => {
  await db.close();
});

describe('invite onboarding switch', () => {
  it('is on by default, and off for anything but true', async () => {
    const me = await db.createUser('switcher');
    const enabled = async () =>
      (await db.query<{ on: boolean }>(me.id, 'select public.invite_onboarding_enabled() as on'))[0]!.on;
    expect(await enabled()).toBe(true);
    await db.admin(`update public.app_config set value = 'false' where key = 'invites.onboarding_enabled'`);
    expect(await enabled()).toBe(false);
    await db.admin(`delete from public.app_config where key = 'invites.onboarding_enabled'`);
    expect(await enabled()).toBe(false);
    await db.admin(`insert into public.app_config (key, value) values ('invites.onboarding_enabled', 'true')`);
    expect(await enabled()).toBe(true);
  });

  it('cannot be read or changed by clients directly, nor called signed out', async () => {
    const me = await db.createUser('switchpeek');
    await expectDbError(db.query(me.id, 'select * from public.app_config'), /permission denied/);
    await expectDbError(
      db.query(me.id, `update public.app_config set value = 'false' where key = 'invites.onboarding_enabled'`),
      /permission denied/,
    );
    const [grant] = await db.admin<{ anon: boolean }>(
      `select has_function_privilege('anon', 'public.invite_onboarding_enabled()', 'execute') as anon`,
    );
    expect(grant!.anon).toBe(false);
  });
});

describe('growth events', () => {
  it('records known events for the caller only', async () => {
    const me = await db.createUser('eventer');
    await log(me, 'invite_screen_viewed');
    await log(me, 'invite_initiated', 'share');
    await log(me, 'invite_confirmed', 'sms');
    await log(me, 'referral_link_opened');
    expect(await events(me)).toEqual([
      { event: 'invite_screen_viewed', method: null },
      { event: 'invite_initiated', method: 'share' },
      { event: 'invite_confirmed', method: 'sms' },
      { event: 'referral_link_opened', method: null },
    ]);
  });

  it('rejects unknown events and methods', async () => {
    const me = await db.createUser('eventbad');
    await expectDbError(log(me, 'signup_completed'), /growth_events_event/);
    await expectDbError(log(me, 'invite_confirmed', 'carrier_pigeon'), /growth_events_method/);
    await expectDbError(log(me, 'referral_link_opened', 'share'), /growth_events_source/);
    expect(await events(me)).toEqual([]);
  });

  it('is private: no client can read, write or forge rows', async () => {
    const me = await db.createUser('eventpeek');
    const other = await db.createUser('eventother');
    await log(other, 'invite_confirmed', 'share');
    await expectDbError(db.query(me.id, 'select * from public.growth_events'), /permission denied/);
    await expectDbError(
      db.query(me.id, `insert into public.growth_events (user_id, event) values ($1, 'invite_confirmed')`, [
        other.id,
      ]),
      /permission denied/,
    );
    await expectDbError(db.query(me.id, 'delete from public.growth_events'), /permission denied/);
    const [grant] = await db.admin<{ anon: boolean }>(
      `select has_function_privilege('anon', 'public.log_growth_event(text, text)', 'execute') as anon`,
    );
    expect(grant!.anon).toBe(false);
  });

  it('requires a signed-in caller', async () => {
    await expectDbError(
      // An empty subject: auth.uid() is null, as for a signed-out request.
      db.query('', `select public.log_growth_event('invite_initiated', 'share')`),
      /not signed in/,
    );
  });

  it('drops events past 60 an hour instead of flooding the table', async () => {
    const me = await db.createUser('eventflood');
    for (let i = 0; i < 65; i++) await log(me, 'invite_initiated', 'share');
    expect((await events(me)).length).toBe(60);
    await db.admin(`update public.growth_events set created_at = now() - interval '2 hours' where user_id = $1`, [
      me.id,
    ]);
    await log(me, 'invite_initiated', 'share');
    expect((await events(me)).length).toBe(61);
  });
});

describe('my_inviter', () => {
  it('tells the new member who invited them, and nobody else', async () => {
    const host = await db.createUser('inv_host');
    const friend = await db.createUser('inv_friend');
    const stranger = await db.createUser('inv_stranger');
    expect(await inviter(friend)).toBeNull();
    await redeem(friend, await code(host));
    expect(await inviter(friend)).toBe(host.id);
    // The inviter isn't told the reverse, and others learn nothing.
    expect(await inviter(host)).toBeNull();
    expect(await inviter(stranger)).toBeNull();    const [grant] = await db.admin<{ anon: boolean }>(
      `select has_function_privilege('anon', 'public.my_inviter()', 'execute') as anon`,
    );
    expect(grant!.anon).toBe(false);
  });

  it('hides an inviter who blocked them or was blocked, suspended or banned', async () => {
    const host = await db.createUser('inv_host2');
    const friend = await db.createUser('inv_friend2');
    await redeem(friend, await code(host));
    expect(await inviter(friend)).toBe(host.id);

    await db.query(host.id, 'insert into public.user_blocks (blocker_id, blocked_id) values ($1, $2)', [
      host.id,
      friend.id,
    ]);
    expect(await inviter(friend)).toBeNull();
    await db.admin('delete from public.user_blocks');

    await db.query(friend.id, 'insert into public.user_blocks (blocker_id, blocked_id) values ($1, $2)', [
      friend.id,
      host.id,
    ]);
    expect(await inviter(friend)).toBeNull();
    await db.admin('delete from public.user_blocks');

    await db.admin('update public.profiles set suspended_at = now() where id = $1', [host.id]);
    expect(await inviter(friend)).toBeNull();
    await db.admin('update public.profiles set suspended_at = null where id = $1', [host.id]);

    await db.admin(`update auth.users set banned_until = now() + interval '1 day' where id = $1`, [host.id]);
    expect(await inviter(friend)).toBeNull();
    await db.admin('update auth.users set banned_until = null where id = $1', [host.id]);
    expect(await inviter(friend)).toBe(host.id);
  });
});
