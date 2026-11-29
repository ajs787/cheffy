import { addComment } from './api';

type Result = { data: unknown; error: unknown };

/** Each `from()` call answers with the next result, and records its chain. */
const mockResults: Result[] = [];
const mockChains: string[][] = [];

jest.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: () => {
      const chain: string[] = [];
      mockChains.push(chain);
      const result = mockResults.shift() ?? { data: null, error: new Error('unexpected query') };
      const builder: Record<string, unknown> = {
        then: (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) =>
          Promise.resolve(result).then(resolve, reject),
      };
      for (const name of ['insert', 'select', 'eq', 'is', 'gte', 'gt', 'order', 'limit']) {
        builder[name] = (...args: unknown[]) => {
          chain.push(`${name}(${args.map((a) => JSON.stringify(a)).join(',')})`.slice(0, 600));
          return builder;
        };
      }
      builder.single = () => Promise.resolve(result);
      return builder;
    },
  },
}));

const row = {
  id: 'c-1',
  post_id: 'p',
  parent_id: null,
  body: 'Looks amazing',
  created_at: '2026-11-28T00:00:00Z',
  like_count: 0,
  reply_count: 0,
  author: { id: 'me', username: 'me', display_name: 'Me', avatar_path: null },
};

beforeEach(() => {
  mockResults.length = 0;
  mockChains.length = 0;
});

describe('addComment', () => {
  it('sends the draft key with the insert', async () => {
    mockResults.push({ data: row, error: null });
    const comment = await addComment('me', 'p', { body: 'Looks amazing', requestId: 'k-1' });
    expect(comment.id).toBe('c-1');
    expect(mockChains).toHaveLength(1);
    expect(mockChains[0]![0]).toContain('"client_request_id":"k-1"');
  });

  it('returns the comment an earlier attempt saved when the key is refused', async () => {
    const already = { code: '23505', message: 'comment already saved' };
    mockResults.push({ data: null, error: already }, { data: [row], error: null });
    const comment = await addComment('me', 'p', { body: 'Looks amazing', requestId: 'k-1' });
    expect(comment.id).toBe('c-1');
    const lookup = mockChains[1]!.join(' ');
    // Only this author's comment with this key.
    expect(lookup).toContain('eq("author_id","me")');
    expect(lookup).toContain('eq("client_request_id","k-1")');
  });

  it('also recovers when the picture is reported as already used', async () => {
    const used = { code: '23505', message: 'attachment already used' };
    mockResults.push({ data: null, error: used }, { data: [row], error: null });
    const comment = await addComment('me', 'p', { body: 'x', uploadId: 'u-1', requestId: 'k-1' });
    expect(comment.id).toBe('c-1');
  });

  it('passes a duplicate through when nothing was saved under the key', async () => {
    const used = { code: '23505', message: 'attachment already used' };
    mockResults.push({ data: null, error: used }, { data: [], error: null });
    await expect(addComment('me', 'p', { body: 'x', uploadId: 'u-1', requestId: 'k-1' })).rejects.toBe(used);
  });

  it('sends without the key if the database has no key column yet', async () => {
    const missing = {
      code: 'PGRST204',
      message: "Could not find the 'client_request_id' column of 'comments'",
    };
    mockResults.push({ data: null, error: missing }, { data: row, error: null });
    const comment = await addComment('me', 'p', { body: 'x', requestId: 'k-1' });
    expect(comment.id).toBe('c-1');
    expect(mockChains[1]![0]).not.toContain('client_request_id');
  });

  it('passes other errors through unchanged', async () => {
    const timeout = { code: '57014', message: 'canceling statement due to statement timeout' };
    mockResults.push({ data: null, error: timeout });
    await expect(addComment('me', 'p', { body: 'x', requestId: 'k-1' })).rejects.toBe(timeout);
    expect(mockChains).toHaveLength(1);
  });
});
