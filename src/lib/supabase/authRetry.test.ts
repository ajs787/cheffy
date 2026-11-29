import { clearRefreshedToken, setTokenRefresher, withAuthRetry } from './authRetry';

const res = (status: number, body = '{}') => new Response(body, { status });
const expired = () => res(401, '{"code":"PGRST303","message":"JWT expired"}');
const REST = 'https://x.supabase.co/rest/v1/posts?select=id';

beforeEach(() => {
  jest.useRealTimers();
  setTokenRefresher(null);
});

describe('withAuthRetry', () => {
  it('refreshes once and resends a request refused with an expired token', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(expired()).mockResolvedValueOnce(res(200, '[1]'));
    const refresh = jest.fn().mockResolvedValue('new-token');
    setTokenRefresher(refresh);
    const response = await withAuthRetry(fetchMock)(REST, { headers: { Authorization: 'Bearer old' } });
    expect(response.status).toBe(200);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(new Headers(fetchMock.mock.calls[1][1].headers).get('Authorization')).toBe('Bearer new-token');
  });

  it('shares one refresh between a burst of expired requests', async () => {
    const fetchMock = jest.fn((_url: RequestInfo | URL, init?: RequestInit) =>
      Promise.resolve(
        new Headers(init?.headers).get('Authorization') === 'Bearer new' ? res(200) : expired(),
      ),
    );
    const refresh = jest.fn(() => new Promise<string>((r) => setTimeout(() => r('new'), 5)));
    setTokenRefresher(refresh);
    const f = withAuthRetry(fetchMock);
    const results = await Promise.all(Array.from({ length: 8 }, () => f(REST, { headers: {} })));
    expect(results.map((r) => r.status)).toEqual(Array(8).fill(200));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('retries at most once (no loop if the new token is refused too)', async () => {
    const fetchMock = jest.fn().mockResolvedValue(expired());
    setTokenRefresher(jest.fn().mockResolvedValue('still-bad'));
    const response = await withAuthRetry(fetchMock)(REST, {});
    expect(response.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('leaves other 401s alone', async () => {
    const fetchMock = jest.fn().mockResolvedValue(res(401, '{"code":"PGRST301","message":"JWSError"}'));
    const refresh = jest.fn();
    setTokenRefresher(refresh);
    expect((await withAuthRetry(fetchMock)(REST, {})).status).toBe(401);
    expect(refresh).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never retries auth endpoints (the refresh itself goes through here)', async () => {
    const fetchMock = jest.fn().mockResolvedValue(expired());
    const refresh = jest.fn();
    setTokenRefresher(refresh);
    await withAuthRetry(fetchMock)('https://x.supabase.co/auth/v1/token?grant_type=refresh_token', {});
    expect(refresh).not.toHaveBeenCalled();
  });

  it('returns the original response when the refresh fails', async () => {
    const fetchMock = jest.fn().mockResolvedValue(expired());
    setTokenRefresher(jest.fn().mockRejectedValue(new Error('refresh token revoked')));
    expect((await withAuthRetry(fetchMock)(REST, {})).status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('passes successful responses straight through', async () => {
    const fetchMock = jest.fn().mockResolvedValue(res(200));
    const refresh = jest.fn();
    setTokenRefresher(refresh);
    expect((await withAuthRetry(fetchMock)(REST, {})).status).toBe(200);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('refreshes again after a sign-out instead of reusing the old token', async () => {
    const fetchMock = jest.fn().mockResolvedValue(expired());
    const refresh = jest.fn().mockResolvedValueOnce('token-a').mockResolvedValueOnce('token-b');
    setTokenRefresher(refresh);
    const f = withAuthRetry(fetchMock);
    await f(REST, {});
    clearRefreshedToken();
    await f(REST, {});
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(new Headers(fetchMock.mock.calls[3][1].headers).get('Authorization')).toBe('Bearer token-b');
  });

  it('also handles Storage reporting an expired token as a 400', async () => {
    const storageExpired = res(
      400,
      '{"statusCode":"403","error":"Unauthorized","message":"\\"exp\\" claim timestamp check failed"}',
    );
    const fetchMock = jest.fn().mockResolvedValueOnce(storageExpired).mockResolvedValueOnce(res(200));
    setTokenRefresher(jest.fn().mockResolvedValue('new'));
    const response = await withAuthRetry(fetchMock)(
      'https://x.supabase.co/storage/v1/object/sign/post-images',
      {
        method: 'POST',
        body: '{"paths":[]}',
      },
    );
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('leaves other 400s alone', async () => {
    const fetchMock = jest.fn().mockResolvedValue(res(400, '{"message":"bad request"}'));
    const refresh = jest.fn();
    setTokenRefresher(refresh);
    expect(
      (await withAuthRetry(fetchMock)('https://x.supabase.co/storage/v1/object/sign/x', {})).status,
    ).toBe(400);
    expect(refresh).not.toHaveBeenCalled();
  });
});
