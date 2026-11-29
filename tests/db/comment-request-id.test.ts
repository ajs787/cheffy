import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expectDbError, TestDb, type TestUser } from './harness';

let db: TestDb;
let cook: TestUser;
let ana: TestUser;
let ben: TestUser;
let postId: string;

const send = (
  user: TestUser,
  body: string,
  key: string | null,
  extra: { parentId?: string; uploadId?: string; authorId?: string } = {},
) =>
  db.query<{ id: string }>(
    user.id,
    `insert into public.comments (post_id, author_id, body, parent_id, media_upload_id, client_request_id)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [postId, extra.authorId ?? user.id, body, extra.parentId ?? null, extra.uploadId ?? null, key],
  );

const countBody = async (body: string) =>
  (await db.admin<{ n: number }>('select count(*)::int n from public.comments where body = $1', [body]))[0]!
    .n;

const upload = async (owner: TestUser) => {
  const id = randomUUID();
  await db.admin(
    `insert into public.comment_uploads (id, owner_id, kind, path, thumb_path, mime, bytes, width, height)
     values ($1, $2, 'photo', $3, $4, 'image/jpeg', 1000, 800, 600)`,
    [id, owner.id, `${owner.id}/${id}.jpg`, `${owner.id}/${id}_t.jpg`],
  );
  return id;
};

beforeAll(async () => {
  db = await TestDb.create();
  cook = await db.createUser('cook');
  ana = await db.createUser('ana');
  ben = await db.createUser('ben');
  postId = await db.createPost(cook.id);
}, 60_000);

afterAll(async () => {
  await db.close();
});

describe('comment request keys', () => {
  it('saves a retried comment once', async () => {
    const key = randomUUID();
    await send(ana, 'Retry me', key);
    await expectDbError(send(ana, 'Retry me', key), /comment already saved/);
    expect(await countBody('Retry me')).toBe(1);
  });

  it('lets the author read the saved comment back by its key', async () => {
    const key = randomUUID();
    const [saved] = await send(ana, 'Find me', key);
    const [found] = await db.query<{ id: string }>(
      ana.id,
      'select id from public.comments where author_id = $1 and client_request_id = $2',
      [ana.id, key],
    );
    expect(found!.id).toBe(saved!.id);
  });

  it('scopes keys to their author', async () => {
    const key = randomUUID();
    await send(ana, 'Same key, Ana', key);
    await send(ben, 'Same key, Ben', key);
    expect(await countBody('Same key, Ana')).toBe(1);
    expect(await countBody('Same key, Ben')).toBe(1);
  });

  it('works for replies', async () => {
    const [top] = await send(cook, 'Top-level', null);
    const key = randomUUID();
    await send(ana, 'A reply', key, { parentId: top!.id });
    await expectDbError(send(ana, 'A reply', key, { parentId: top!.id }), /comment already saved/);
    expect(await countBody('A reply')).toBe(1);
  });

  it("can't be used to post as someone else", async () => {
    await expectDbError(send(ben, 'Pretending', randomUUID(), { authorId: ana.id }), /row-level security/);
    expect(await countBody('Pretending')).toBe(0);
  });

  it('reports a retried picture comment as already saved, not "attachment already used"', async () => {
    const key = randomUUID();
    const uploadId = await upload(ana);
    await send(ana, 'With a photo', key, { uploadId });
    await expectDbError(send(ana, 'With a photo', key, { uploadId }), /comment already saved/);
    expect(await countBody('With a photo')).toBe(1);
  });

  it('reports a retry as already saved even at the hourly limit', async () => {
    await db.admin(
      `insert into public.app_config (key, value) values ('comments.hourly_limit', '1')
       on conflict (key) do update set value = excluded.value`,
    );
    const fresh = await db.createUser('fresh');
    const key = randomUUID();
    await send(fresh, 'At the limit', key);
    await expectDbError(send(fresh, 'At the limit', key), /comment already saved/);
    await db.admin(`delete from public.app_config where key = 'comments.hourly_limit'`);
  });

  it('leaves comments without a key alone (old apps)', async () => {
    await send(ana, 'No key', null);
    await send(ana, 'No key', null);
    expect(await countBody('No key')).toBe(2);
  });

  it("doesn't let anyone change a key after posting", async () => {
    const [saved] = await send(ana, 'Key stays', randomUUID());
    await expectDbError(
      db.query(ana.id, 'update public.comments set client_request_id = $1 where id = $2', [
        randomUUID(),
        saved!.id,
      ]),
      /permission denied/,
    );
  });

  it('rolls back cleanly, keeping the comments', async () => {
    const before = await countBody('Retry me');
    await db.pg.exec(
      readFileSync(
        join(__dirname, '../../supabase/rollback/20261128000002_comment_request_id.down.sql'),
        'utf8',
      ),
    );
    expect(await countBody('Retry me')).toBe(before);
    await expectDbError(send(ana, 'Has a key', randomUUID()), /client_request_id/);
    await db.query(
      ana.id,
      `insert into public.comments (post_id, author_id, body) values ($1, $2, 'No key after rollback')`,
      [postId, ana.id],
    );
    expect(await countBody('No key after rollback')).toBe(1);
  });
});
