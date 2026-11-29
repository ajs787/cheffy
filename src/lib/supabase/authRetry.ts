/**
 * One retry for requests the server refused with an expired access token.
 *
 * supabase-js refreshes the token from the phone's clock. A phone whose clock
 * is behind (or a request fired the moment the app wakes up) can send a token
 * the server already considers expired: in production that showed up as
 * bursts of 401s (2026-11-28). Here the server's answer decides: a 401 that
 * says "JWT expired" triggers one session refresh, shared by every request
 * waiting on it, and each of those requests is sent again once.
 *
 * Safe for writes: the server refuses an expired token before running
 * anything. Other 401s (bad token, no session, wrong password) are returned
 * as they are, auth endpoints are never retried, and a failed refresh returns
 * the original response, so there's no loop and no refresh storm.
 */
type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** Refreshes the session and returns the new access token, or null. */
type Refresher = () => Promise<string | null>;

let refresher: Refresher | null = null;
let inFlight: Promise<string | null> | null = null;

export function setTokenRefresher(fn: Refresher | null): void {
  refresher = fn;
  inFlight = null;
}

/** Forget a recent refresh (sign-out or another account signing in). */
export function clearRefreshedToken(): void {
  inFlight = null;
}

function refreshOnce(): Promise<string | null> {
  if (!refresher) return Promise.resolve(null);
  if (inFlight) return inFlight;
  const current: Promise<string | null> = refresher()
    .catch(() => null)
    .finally(() => {
      // Reused by the rest of this expired burst for a few seconds, then let
      // a later burst refresh again (unless a newer refresh replaced it).
      setTimeout(() => {
        if (inFlight === current) inFlight = null;
      }, 5_000);
    });
  inFlight = current;
  return current;
}

/**
 * The server said the token is expired: PostgREST (401 PGRST303 "JWT expired")
 * or Storage, which answers 400/403 with `"exp" claim timestamp check failed`.
 */
export async function isExpiredTokenResponse(response: Response, url = ''): Promise<boolean> {
  const storage = url.includes('/storage/v1/');
  if (response.status !== 401 && !(storage && (response.status === 400 || response.status === 403)))
    return false;
  try {
    const text = await response.clone().text();
    return /jwt expired|PGRST303|token is expired|exp.{0,3} claim timestamp check failed/i.test(text);
  } catch {
    return false;
  }
}

const urlOf = (input: RequestInfo | URL) =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

/** Bodies that can be sent a second time as they are. */
const resendable = (body: RequestInit['body']) =>
  body == null || typeof body === 'string' || (typeof FormData !== 'undefined' && body instanceof FormData);

export function withAuthRetry(fetchImpl: Fetch): Fetch {
  return async (input, init) => {
    const response = await fetchImpl(input, init);
    const url = urlOf(input);
    if (
      response.status < 400 ||
      url.includes('/auth/v1/') ||
      typeof input !== 'string' ||
      !resendable(init?.body) ||
      !(await isExpiredTokenResponse(response, url))
    ) {
      return response;
    }
    const token = await refreshOnce();
    if (!token) return response;
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return fetchImpl(input, { ...init, headers });
  };
}
