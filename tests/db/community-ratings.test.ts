import { expectDbError, TestDb, type TestUser } from './harness';

let db: TestDb;

interface Summary {
  rating_count: number;
  average: string | null;
  my_rating: string | null;
  can_rate: boolean;
}

const summary = async (user: TestUser | null, post: string): Promise<Summary | null> => {
  const rows = await db.query<Summary>(
    user?.id ?? '',
    'select * from public.community_rating_summary($1)',
    [post],
  );
  return rows[0] ?? null;
};
const rate = (user: TestUser, post: string, rating: number) =>
  db.query(user.id, 'select public.rate_post($1, $2)', [post, rating]);
const unrate = (user: TestUser, post: string) => db.query(user.id, 'select public.unrate_post($1)', [post]);
const setFlag = (key: string, on: boolean) =>
  db.admin(`update public.app_config set value = $2::jsonb where key = $1`, [key, on ? 'true' : 'false']);
const ratingNotes = (user: TestUser) =>
  db.query<{ id: string; actor_id: string | null; post_id: string; read_at: string | null }>(
    user.id,
    `select id, actor_id, post_id, read_at from public.notifications where type = 'community_rating' order by created_at`,
  );
/** Totals as stored, next to the real aggregate (they must always agree). */
const totals = async (post: string) => {
  const [stored] = await db.admin<{ c: number | null; s: string | null }>(
    'select rating_count as c, rating_sum::text as s from public.community_rating_totals where post_id = $1',
    [post],
  );
  const [real] = await db.admin<{ c: number; s: string }>(
    'select count(*)::int as c, coalesce(sum(rating), 0)::numeric(12,1)::text as s from public.community_ratings where post_id = $1',
    [post],
  );
  return { stored: { c: stored?.c ?? 0, s: stored?.s ?? '0.0' }, real: { c: real!.c, s: real!.s } };
};

let n = 0;
const user = (name: string) => db.createUser(`${name}${++n}`);

beforeAll(async () => {
  db = await TestDb.create();
}, 60_000);

afterAll(async () => {
  await db.close();
});

describe('switches', () => {
  afterEach(async () => {
    await setFlag('community_ratings.enabled', true);
    await setFlag('community_ratings.notify_enabled', true);
  });

  it('defaults: feature and notifications on', async () => {
    const rows = await db.admin<{ key: string; value: unknown }>(
      `select key, value from public.app_config where key like 'community_ratings.%' order by key`,
    );
    expect(rows).toEqual([
      { key: 'community_ratings.enabled', value: true },
      { key: 'community_ratings.notify_enabled', value: true },
    ]);
  });

  it('turning the feature off hides the summary and refuses ratings', async () => {
    const chef = await user('swchef');
    const fan = await user('swfan');
    const post = await db.createPost(chef.id);
    await setFlag('community_ratings.enabled', false);
    expect(await summary(fan, post)).toBeNull();
    await expectDbError(rate(fan, post, 8), /can't rate/);
    await setFlag('community_ratings.enabled', true);
    expect(await summary(fan, post)).toMatchObject({ rating_count: 0, can_rate: true });
  });

  it('clients cannot read the tables or the config, and anon has no functions', async () => {
    const me = await user('peek');
    await expectDbError(db.query(me.id, 'select * from public.community_ratings'), /permission denied/);
    await expectDbError(db.query(me.id, 'select * from public.community_rating_totals'), /permission denied/);
    await expectDbError(
      db.query(me.id, `insert into public.community_ratings (post_id, user_id, rating) values (gen_random_uuid(), $1, 10)`, [
        me.id,
      ]),
      /permission denied/,
    );
    const [grants] = await db.admin<Record<string, boolean>>(`
      select
        has_function_privilege('anon', 'public.community_rating_summary(uuid)', 'execute') as summary,
        has_function_privilege('anon', 'public.rate_post(uuid, numeric)', 'execute') as rate,
        has_function_privilege('anon', 'public.unrate_post(uuid)', 'execute') as unrate,
        has_function_privilege('anon', 'public.can_community_rate(uuid)', 'execute') as can,
        has_function_privilege('authenticated', 'public.config_flag(text)', 'execute') as flag
    `);
    expect(grants).toEqual({ summary: false, rate: false, unrate: false, can: false, flag: false });
  });
});

describe('rating and the summary', () => {
  it('zero ratings: no average, the viewer can rate, the creator cannot', async () => {
    const chef = await user('zchef');
    const fan = await user('zfan');
    const post = await db.createPost(chef.id);
    expect(await summary(fan, post)).toEqual({ rating_count: 0, average: null, my_rating: null, can_rate: true });
    expect(await summary(chef, post)).toEqual({ rating_count: 0, average: null, my_rating: null, can_rate: false });
  });

  it('the average shows from the first rating (minimum is one)', async () => {
    const chef = await user('ochef');
    const a = await user('oa');
    const b = await user('ob');
    const post = await db.createPost(chef.id);
    const [min] = await db.query<{ n: number }>(a.id, 'select public.community_rating_min_count() as n');
    expect(min!.n).toBe(1);
    await rate(a, post, 8.7);
    expect(await summary(a, post)).toEqual({ rating_count: 1, average: '8.7', my_rating: '8.7', can_rate: true });
    expect(await summary(chef, post)).toMatchObject({ rating_count: 1, average: '8.7', my_rating: null });
    await rate(b, post, 6);
    expect(await summary(chef, post)).toMatchObject({ rating_count: 2, average: '7.4' });
  });

  it('updates and removals move the average; none once every rating is gone', async () => {
    const chef = await user('mchef');
    const [a, b, c] = [await user('ma'), await user('mb'), await user('mc')];
    const post = await db.createPost(chef.id);
    await rate(a!, post, 9);
    await rate(b!, post, 8);
    await rate(c!, post, 6.5);
    expect(await summary(chef, post)).toMatchObject({ rating_count: 3, average: '7.8' });
    await rate(c!, post, 10);
    expect(await summary(chef, post)).toMatchObject({ rating_count: 3, average: '9.0' });
    await unrate(c!, post);
    expect(await summary(chef, post)).toMatchObject({ rating_count: 2, average: '8.5' });
    expect(await summary(c!, post)).toMatchObject({ my_rating: null, can_rate: true });
    await unrate(a!, post);
    await unrate(b!, post);
    expect(await summary(chef, post)).toMatchObject({ rating_count: 0, average: null });
    const t = await totals(post);
    expect(t.stored).toEqual(t.real);
  });

  it('re-rating replaces the rating instead of adding one', async () => {
    const chef = await user('rchef');
    const fan = await user('rfan');
    const post = await db.createPost(chef.id);
    await rate(fan, post, 5);
    await rate(fan, post, 5);
    await rate(fan, post, 7.2);
    expect(await summary(fan, post)).toMatchObject({ rating_count: 1, my_rating: '7.2' });
    const t = await totals(post);
    expect(t.stored).toEqual({ c: 1, s: '7.2' });
    expect(t.stored).toEqual(t.real);
  });

  it('rounds to one decimal and rejects out-of-range scores', async () => {
    const chef = await user('vchef');
    const fan = await user('vfan');
    const post = await db.createPost(chef.id);
    await rate(fan, post, 8.66);
    expect(await summary(fan, post)).toMatchObject({ my_rating: '8.7' });
    await expectDbError(rate(fan, post, -0.1), /between 0 and 10/);
    await expectDbError(rate(fan, post, 10.1), /between 0 and 10/);
    await expectDbError(db.query(fan.id, 'select public.rate_post($1, null)', [post]), /between 0 and 10/);
    await rate(fan, post, 0);
    await rate(fan, post, 10);
    expect(await summary(fan, post)).toMatchObject({ my_rating: '10.0' });
  });

  it('never touches the creator rating or co-creator ratings', async () => {
    const chef = await user('kchef');
    const fan = await user('kfan');
    const post = await db.createPost(chef.id, { rating: 9.2 });
    await rate(fan, post, 3);
    const [row] = await db.admin<{ rating: string }>('select rating::text from public.posts where id = $1', [post]);
    expect(row!.rating).toBe('9.2');
  });

  it('removing a rating that does not exist is a no-op', async () => {
    const chef = await user('nchef');
    const fan = await user('nfan');
    const post = await db.createPost(chef.id);
    await unrate(fan, post);
    expect(await summary(fan, post)).toMatchObject({ rating_count: 0 });
  });
});

describe('who can rate', () => {
  it('signed out: no summary and no rating', async () => {
    const chef = await user('sochef');
    const post = await db.createPost(chef.id);
    expect(await summary(null, post)).toBeNull();
    await expectDbError(db.query('', 'select public.rate_post($1, 5)', [post]), /not signed in|permission denied/);
  });

  it('co-creators, invited or accepted, cannot add a community rating', async () => {
    const chef = await user('cchef');
    const accepted = await user('cacc');
    const invited = await user('cinv');
    const declined = await user('cdec');
    const post = await db.createPost(chef.id);
    await db.admin(
      `insert into public.post_collaborators (post_id, user_id, status, invited_by) values
        ($1, $2, 'accepted', $5), ($1, $3, 'pending', $5), ($1, $4, 'declined', $5)`,
      [post, accepted.id, invited.id, declined.id, chef.id],
    );
    for (const u of [accepted, invited]) {
      expect(await summary(u, post)).toMatchObject({ can_rate: false });
      await expectDbError(rate(u, post, 7), /can't rate/);
    }
    expect(await summary(declined, post)).toMatchObject({ can_rate: true });
    await rate(declined, post, 7);
  });

  it('being invited as a co-creator removes an earlier community rating', async () => {
    const chef = await user('ichef');
    const fan = await user('ifan');
    const other = await user('iother');
    const post = await db.createPost(chef.id);
    await rate(fan, post, 10);
    await rate(other, post, 4);
    await db.query(chef.id, 'select public.invite_collaborators($1, $2::uuid[])', [post, [fan.id]]);
    expect(await summary(fan, post)).toMatchObject({ rating_count: 1, my_rating: null, can_rate: false });
    const t = await totals(post);
    expect(t.stored).toEqual({ c: 1, s: '4.0' });
  });

  it('the creator cannot rate their own post', async () => {
    const chef = await user('selfchef');
    const post = await db.createPost(chef.id);
    await expectDbError(rate(chef, post, 10), /can't rate/);
  });

  it('followers-only posts and private accounts follow the visibility rules', async () => {
    const chef = await user('fchef');
    const follower = await user('ffol');
    const stranger = await user('fstr');
    const post = await db.createPost(chef.id, { visibility: 'followers' });
    await db.follow(follower.id, chef.id);
    expect(await summary(stranger, post)).toBeNull();
    await expectDbError(rate(stranger, post, 5), /can't rate/);
    await rate(follower, post, 5);

    const priv = await user('pchef');
    await db.admin('update public.profiles set is_private = true where id = $1', [priv.id]);
    const ppost = await db.createPost(priv.id);
    expect(await summary(stranger, ppost)).toBeNull();
    await expectDbError(rate(stranger, ppost, 5), /can't rate/);
  });

  it('drafts, private posts, removed posts and missing posts cannot be rated', async () => {
    const chef = await user('dchef');
    const fan = await user('dfan');
    const draft = await db.createPost(chef.id, { status: 'draft', rating: null });
    const priv = await db.createPost(chef.id, { visibility: 'private' });
    const removed = await db.createPost(chef.id);
    await db.admin(`update public.posts set status = 'removed', removed_at = now() where id = $1`, [removed]);
    for (const p of [draft, priv, removed, '00000000-0000-0000-0000-000000000000']) {
      expect(await summary(fan, p)).toBeNull();
      await expectDbError(rate(fan, p, 5), /can't rate/);
    }
  });

  it('suspended people cannot rate', async () => {
    const chef = await user('suchef');
    const fan = await user('sufan');
    const post = await db.createPost(chef.id);
    await db.admin('update public.profiles set suspended_at = now() where id = $1', [fan.id]);
    expect(await summary(fan, post)).toMatchObject({ can_rate: false });
    await expectDbError(rate(fan, post, 5), /can't rate/);
  });

  it('someone suspended after rating still sees and can remove their rating', async () => {
    const chef = await user('su2chef');
    const fan = await user('su2fan');
    const post = await db.createPost(chef.id);
    await rate(fan, post, 6);
    await db.admin('update public.profiles set suspended_at = now() where id = $1', [fan.id]);
    expect(await summary(fan, post)).toMatchObject({ my_rating: '6.0', can_rate: false });
    await unrate(fan, post);
    expect(await summary(fan, post)).toMatchObject({ rating_count: 0, my_rating: null });
  });
});

describe('privacy changes', () => {
  it('a block removes ratings both ways and stops new ones', async () => {
    const chef = await user('bchef');
    const fan = await user('bfan');
    const other = await user('bother');
    const chefPost = await db.createPost(chef.id);
    const fanPost = await db.createPost(fan.id);
    await rate(fan, chefPost, 2);
    await rate(chef, fanPost, 9);
    await rate(other, chefPost, 8);
    await db.query(chef.id, 'insert into public.user_blocks (blocker_id, blocked_id) values ($1, $2)', [
      chef.id,
      fan.id,
    ]);
    expect(await summary(chef, chefPost)).toMatchObject({ rating_count: 1 });
    expect(await summary(fan, fanPost)).toMatchObject({ rating_count: 0 });
    expect(await summary(fan, chefPost)).toBeNull();
    await expectDbError(rate(fan, chefPost, 2), /can't rate/);
    const t = await totals(chefPost);
    expect(t.stored).toEqual(t.real);
  });

  it('a post made private hides the summary from raters, who can still remove their rating', async () => {
    const chef = await user('hchef');
    const fan = await user('hfan');
    const post = await db.createPost(chef.id);
    await rate(fan, post, 6);
    await db.query(chef.id, `update public.posts set visibility = 'private' where id = $1`, [post]);
    expect(await summary(fan, post)).toBeNull();
    await expectDbError(rate(fan, post, 7), /can't rate/);
    expect(await summary(chef, post)).toMatchObject({ rating_count: 1 });
    await unrate(fan, post);
    expect(await summary(chef, post)).toMatchObject({ rating_count: 0 });
  });

  it('deleting a rated post, or a rater account, keeps totals consistent', async () => {
    const chef = await user('xchef');
    const fan = await user('xfan');
    const fan2 = await user('xfan');
    const post = await db.createPost(chef.id);
    await rate(fan, post, 4);
    await rate(fan2, post, 6);
    await db.admin('delete from auth.users where id = $1', [fan2.id]);
    let t = await totals(post);
    expect(t.stored).toEqual({ c: 1, s: '4.0' });
    await db.query(chef.id, 'delete from public.posts where id = $1', [post]);
    t = await totals(post);
    expect(t.stored).toEqual({ c: 0, s: '0.0' });
    expect(t.real).toEqual({ c: 0, s: '0.0' });
  });
});

describe('notifications', () => {
  afterEach(async () => {
    await setFlag('community_ratings.notify_enabled', true);
  });

  it('can be switched off', async () => {
    await setFlag('community_ratings.notify_enabled', false);
    const chef = await user('nochef');
    const fan = await user('nofan');
    const post = await db.createPost(chef.id);
    await rate(fan, post, 8);
    expect(await ratingNotes(chef)).toEqual([]);
  });

  it('are anonymous, one per post, and push at most once while unread', async () => {
    const chef = await user('gchef');
    const [a, b] = [await user('ga'), await user('gb')];
    const post = await db.createPost(chef.id);
    const count = async () =>
      (await db.admin<{ c: number }>('select count(*)::int as c from public.notifications'))[0]!.c;
    const before = await count();
    await rate(a!, post, 8);
    let notes = await ratingNotes(chef);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ actor_id: null, post_id: post, read_at: null });
    const firstId = notes[0]!.id;

    // More ratings move the same unread row up (an update: no second push).
    await rate(b!, post, 3);
    await rate(b!, post, 4);
    await unrate(b!, post);
    await rate(b!, post, 5);
    notes = await ratingNotes(chef);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ id: firstId, actor_id: null });
    expect((await count()) - before).toBe(1);

    // Read, then a new rating within the hour: nothing new is sent.
    await db.query(chef.id, 'update public.notifications set read_at = now() where id = $1', [firstId]);
    await rate(await user('gc'), post, 9);
    notes = await ratingNotes(chef);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.id).toBe(firstId);

    // After the quiet hour, the next rating sends a fresh one.
    await db.admin(`update public.notifications set created_at = now() - interval '2 hours' where id = $1`, [
      firstId,
    ]);
    await rate(await user('gd'), post, 7);
    notes = await ratingNotes(chef);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.id).not.toBe(firstId);
    expect(notes[0]).toMatchObject({ actor_id: null, read_at: null });

    // No rater id or score is stored anywhere on the row.
    const [raw] = await db.admin<Record<string, unknown>>('select * from public.notifications where id = $1', [
      notes[0]!.id,
    ]);
    expect(Object.values(raw!)).not.toContain(a!.id);
    expect(Object.keys(raw!)).not.toContain('rating');
  });

  it('push text names nobody and follows the likes preference', async () => {
    const chef = await user('pchef');
    const fan = await user('pfan');
    const post = await db.createPost(chef.id, { title: 'Lemon Tart' });
    await rate(fan, post, 8);
    const [msg] = await db.admin<{ m: { body: string; data: { path: string } } }>(
      `select public.push_message(n) as m from public.notifications n
       where n.recipient_id = $1 and n.type = 'community_rating'`,
      [chef.id],
    );
    expect(msg!.m.body).toBe('A chef rated the look of your Lemon Tart');
    expect(msg!.m.body).not.toContain(fan.username);
    expect(msg!.m.data.path).toBe(`/post/${post}`);

    const wanted = async () =>
      (
        await db.admin<{ w: boolean }>(`select public.push_wanted($1, 'community_rating') as w`, [chef.id])
      )[0]!.w;
    expect(await wanted()).toBe(true);
    await db.admin(
      `insert into public.notification_preferences (user_id, follows, likes, comments, mentions)
       values ($1, true, false, true, true)`,
      [chef.id],
    );
    expect(await wanted()).toBe(false);
  });
});
