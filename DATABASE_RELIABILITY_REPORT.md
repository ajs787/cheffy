# Database reliability report (Phase A)

2026-11-28 · branch `comment-reliability` · evidence read-only from the live project
(`yqzycfujpzibzkkdybyu`). No production data, settings or schema were changed.

## Summary

The "comments fail when 4–5 people are active" problem is **not** caused by comments,
connection limits or locks. It is caused by **bursts of heavy read queries from the Discover
screen** on a small database. When a few people open Discover around the same time, dozens of
heavy queries queue up, statements hit the 8-second timeout, and anything caught in that
window fails, including other people's comment inserts.

| Status | Item |
| --- | --- |
| COMPLETE AND VERIFIED (logs) | Diagnosis of the 2026-11-28 01:53 UTC failure burst |
| IMPLEMENTED BUT NOT FULLY VERIFIED | Discover burst cap, duplicate-request fix, retry-safe comments (unit tests pass; not measured in production or on a device) |
| BLOCKED | Concurrency load tests (no staging project exists) |
| NOT STARTED | Database-side query optimization (needs a migration and your approval) |

## Evidence

**Instance:** `max_connections` 60, `shared_buffers` 224 MB, statement timeout 8 s for
signed-in users (3 s anon), lock timeout 8 s. Data is small: 173 posts, 52 profiles,
534 likes, 297 comments, 1,163 notifications.

**Gateway logs, 7 days (2026-11-21 → 11-28):** about 8,900 requests, 6,721 from build 16 (1.1.0).
Errors:
- 4 × HTTP 500: 3 × `rpc/discover_posts`, 1 × `POST /comments`. All on 11-28 between
  01:53:38 and 01:54:23 UTC.
- 90 × HTTP 401 on build 16, spread across reads (expired access tokens; see below).
- 1 × 409 on `likes` (a duplicate like, handled).

**Postgres logs, same window:** 5 × "canceling statement due to statement timeout", all at
01:53:53–01:54:36 UTC on 11-28. No deadlocks, no "too many connections", no lock timeouts.

**The burst (01:53:38 UTC):** one app opened Discover and fired **13 `discover_posts` calls in
the same second**, alongside `trending_taxonomy`, `new_members`, `get_rankings` and others. Two
of the 13 failed with 500. Ten seconds later (01:53:48) another person's comment insert failed
with 500, then the statement timeouts were logged. The same 13–16-call pattern shows up every
time Discover opens (e.g. 01:45:14 and 01:45:43).

**Query cost (`pg_stat_statements`, since 2026-10-25):**

| Query | Calls | Mean | Max |
| --- | --- | --- | --- |
| `discover_posts` (main shapes) | 4,253 / 1,365 | 387 / 467 ms | 2.1 / 5.9 s |
| `taste_posts` | 147 | 1,476 ms | 3.1 s |
| `taste_topics` | 131 | 1,151 ms | 2.3 s |
| `trending_taxonomy` | 217 | 1,082 ms | 4.5 s |
| `profile_stats` | 3,103 | 58 ms | 5.7 s |
| `get_rankings` | 1,793 | 89 ms | 6.2 s |
| Realtime change polling | 1.62 M | 5.9 ms | 11.8 s |

These are slow for so little data: most of the cost is per-row RLS checks (`can_view_post()`)
and PostgREST embeds. Realtime polling is the largest total (9,501 s) but averages about 0.3%
of one CPU. It is not what caused the bursts. Only `notifications` is in the Realtime
publication, which is already narrow.

## Root causes

1. **Discover fans out.** Each open runs one `discover_posts` per row: 4 fixed rows, up to
   4 trending rows, 3 category tiles (each fetching 10 full posts just for one cover photo)
   and the "Just posted" grid. With Most Hated, two "For your taste" calls, trending and
   suggested people, that's 15–17 heavy queries at once.
2. **Each of those queries is slow** (0.4–1.5 s average) on a small instance, so a few
   simultaneous Discover opens queue past the 8 s statement timeout.
3. **Comment failures were collateral.** The only failed comment insert in 7 days happened
   inside that queue. Comment inserts themselves are fast.
4. **Comment sends weren't retry-safe.** A response lost after the server saved the comment
   (likely during exactly these slowdowns), followed by a resend, would post it twice.
5. **Duplicate requests.** Every notification refresh fetched the unread count twice, because
   `['activity']` is a prefix of `['activity', 'unread']`.

Ruled out by the evidence: connection exhaustion, lock contention or deadlocks, database
restarts, rate limiting, notification fan-out, and Realtime subscription count.

## Changes in this branch (app only, no migration)

- **Discover burst cap:** Discover's rows load at most 3 at a time per app
  (`src/utils/concurrency.ts`, used by `useDiscoverSection`). One Discover open now puts
  3 row queries on the database at a time instead of ~13. "Just posted" and Browse grids
  skip the queue so what people scroll isn't delayed.
- **Category tiles** fetch 5 posts instead of 10 (only the cover is shown).
- **Discover rows** stay fresh 5 minutes instead of 2 (they cover weeks of posts).
- **Unread count** fetched once per refresh (`exact: true` on the activity invalidations).
- **Retry-safe comments:** after a failed send, resending the *unchanged* draft first looks for
  a comment you already saved on that post since the first attempt (same text, thread and
  attachment, and never at or before your last successful comment) and uses it instead of
  inserting again. If the list already shows it, the placeholder is dropped instead of
  showing it twice. A first send, or an edited draft, has no extra lookup.

  **Known limit:** if the first insert is still queued on the server when you resend (the
  app gives up after 20 s, the server may still finish), both can be saved. Closing that gap
  needs a database idempotency key: a migration plus an INSERT grant on that column.

  Why not a client-chosen id: `comments` grants INSERT on specific columns only (not `id`).
  A DB test caught this before it shipped. A cleaner idempotency key needs a migration.
- Existing comment UX already met the brief: an immediate sending state, the send button
  disabled while sending, the draft kept on failure with a clear message, optimistic display
  reconciled with the server row.

## Independent review

A read-only security reviewer found no issues. A read-only quality reviewer found 7 issues.
Six are fixed:
- false reuse of an older identical comment;
- the same comment shown twice after a refetch;
- a race in the limiter;
- grids queued behind rows;
- reply-target and edit changes;
- the lookup failing on very long comments.

The cover-photo fallback was moved to 5 posts. The in-flight duplicate is the known limit above.

## Recommended next steps (need your approval)

1. **Optimize the Discover queries in the database** (migration). Options:
   - one `discover_home` RPC that returns all rows' first items in a single call;
   - cheaper visibility checks for public posts;
   - indexes for the `top` / `loved` sorts within a time window.

   Measure with `EXPLAIN ANALYZE` in a staging copy first.
2. **Staging project for load tests.** The brief's 5/10/25/50-user tests must not run against
   production. A Supabase branch or a second project with representative data is needed. It
   may cost money.
3. **Compute size.** The instance is very small. A larger compute tier is an option, but it
   only hides the burst. Do it after (1), if at all.
4. **401s:** 90 requests carried expired tokens. supabase-js refreshes on foreground, but
   requests that fire first still fail. Retrying once after a token refresh would remove most of these.

## How this was checked

- Read-only: `supabase logs` (gateway, Postgres and Storage, per day), `pg_stat_statements`,
  `pg_settings`, role settings, publication tables, row counts.
- Tests: the full suite (typecheck, lint, app and PGlite DB tests). See PROGRESS.md for results.
- Not checked: device behaviour of the new code, or production load after the change (not
  released).

---

# Phase A.2: fixing database performance at the source

2026-11-28 · branch `db-performance` (stacked on `comment-reliability`, PR #16). Nothing has
been applied to production. Everything below was measured locally, or read read-only from the
live project.

| Status | Item |
| --- | --- |
| IMPLEMENTED BUT NOT FULLY VERIFIED | Discover migration (verified locally: results identical, 5–20× less work; not run on Supabase) |
| IMPLEMENTED BUT NOT FULLY VERIFIED | Comment request keys (DB + app; verified in PGlite and unit tests) |
| IMPLEMENTED BUT NOT FULLY VERIFIED | Expired-token retry (unit-tested; needs a device and a release) |
| BLOCKED | Staged concurrent-load tests (no staging environment yet; options and costs below) |

## 1. Root cause of the expensive queries

The cost was not the data (173 posts). It was **how often visibility was re-checked**:

- `posts` RLS calls `can_view_post()`. That function called `can_view_content_of()`, which
  called `is_blocked_between()` (plpgsql), `is_private_account()` and `is_following()`. When the
  answer was no, the policy also called `collaboration_status()` (plpgsql). That's up to 6
  function calls per post row.
- Every child table (`post_images`, `post_tags`, `post_categories`, `post_collaborators`,
  `post_evaluations`, `likes`) has a policy of `exists (select 1 from posts where id = post_id)`.
  That **re-runs the posts policy for every child row**. Embedding a 10-post Discover row
  re-checked visibility about 100 times.
- `taste_topics`, `taste_posts` and `trending_taxonomy` ran as the caller and scanned **all**
  of `post_tags` and `post_categories`. Each row re-checked its post through the policy chain.

Measured on PGlite with synthetic data and RLS on, as one signed-in viewer:
`trending_taxonomy` ran `can_view_post` up to 38,773 times per call, `taste_topics` up to
24,933, and a single Discover row about 5,000. Production `pg_stat_statements` means
(387–1,476 ms) match this pattern.

## 2. Proposed migrations

| File | sha256 (first 16) | What it does |
| --- | --- | --- |
| `supabase/migrations/20261128000001_discover_performance.sql` | `682bddf09936307c` | Flattens `can_view_post`, `can_view_content_of` and `collaboration_status`. Adds `visible_posts(viewer)`, the posts policy written as inlinable joins, not callable by clients. Makes `discover_posts`, `taste_topics`, `taste_posts` and `trending_taxonomy` SECURITY DEFINER, reading through `visible_posts`. **Same signatures, same results.** |
| `supabase/migrations/20261128000002_comment_request_id.sql` | `b86d8ea7c5aa88a5` | `comments.client_request_id`, unique per author. A first-firing trigger refuses a repeat with `comment already saved`. Column insert grant only. |

No new indexes: the plans use the existing ones (`user_blocks` both ways, `follows_pkey`,
`profiles_pkey`, `post_collaborators_pkey`, `post_tags_pkey`, `post_categories_pkey`,
`posts_recent_idx`). Nothing in the measurements justified adding one.

**`discover_home` (one combined call), evaluated and not recommended now.** After this
migration each Discover row costs 6–9 ms of database time (26 ms at 10k posts), and visibility
is computed once per call. A combined call would save the per-call `auth.uid()` lookup and
round trips, but it would:
- return one large payload,
- lose per-row caching and the limiter's spreading,
- need a new client data layer.

It's worth reconsidering only if network round trips (not database work) become the bottleneck.

## 3. Before and after (same data, same viewer, results identical)

PGlite (single-process WebAssembly Postgres) runs slower than the real server, so compare the
columns with each other. "Helper calls" counts the visibility functions actually executed.

**500 people, 2,000 posts** (about 10× production):

| Query | Before | After | Helper calls before → after |
| --- | --- | --- | --- |
| Discover "Top rated" (with embeds) | 28.6 ms | 8.0 ms | 5,872 → 595 |
| Discover "Most liked" | 15.0 ms | 7.9 ms | 9,639 → 896 |
| Discover "From your friends" | 22.0 ms | 6.8 ms | 15,512 → 609 |
| Discover "Budget Eats" | 12.9 ms | 6.5 ms | 8,001 → 560 |
| "Just posted" | 10.5 ms | 8.7 ms | 5,201 → 1,176 |
| `taste_topics` | 275.8 ms | 13.0 ms | 95,475 → 0 |
| `taste_posts` | 396.2 ms | 45.2 ms | 45,919 → 0 |
| `trending_taxonomy` | 166.1 ms | 6.8 ms | 19,549 → 0 |
| Plain posts read (feed/profile, 50) | 24.5 ms | 19.9 ms | 13,685 → 3,801 |

**2,000 people, 10,000 posts** (scaling check):

| Query | Before | After |
| --- | --- | --- |
| Discover "Top rated" | 127.1 ms | 25.9 ms |
| Discover "From your friends" | 83.0 ms | 12.5 ms |
| `taste_topics` | 1,448.6 ms | 75.2 ms |
| `taste_posts` | 2,110.4 ms | 236.9 ms |
| `trending_taxonomy` | 918.6 ms | 41.5 ms |
| Plain posts read (50) | 24.4 ms | 25.0 ms (helper calls 12,761 → 3,563; time is elsewhere) |

A full Discover open went from about 760 ms to about 155 ms of database time (500/2,000
data), before the app's 3-at-a-time limiter even applies.

**Remaining limit:** `taste_posts` still scores every visible post from the past year, and
`taste_topics` counts every visible post. At 10k posts they take 75–240 ms. When post counts
grow well past that, tighten their windows (e.g. 90 days) or precompute daily.

How to reproduce:
`PERF=1 NODE_OPTIONS=--experimental-vm-modules npx jest --selectProjects db --testPathPatterns perf/discover`
(`PERF_USERS` / `PERF_POSTS` for size).

Query plans were read with `EXPLAIN ANALYZE` in PGlite. The first version of `taste_posts` was
**slower** (a nested loop rescanned 1M rows); it was rewritten to per-post index lookups.
Production plans can't be read as a signed-in user from the CLI (role switching is blocked in
read-only mode); they need the staging environment.

## 4. RLS and security review

- **Equivalence test** (`tests/db/discover-performance.test.ts`): builds the schema without
  the migration, seeds 60 people and 400 posts with every case, and records what each viewer
  gets. The cases are: private accounts, followers-only and private posts, drafts, removed
  posts, blocks both ways, pending, accepted, declined and removed Co-Chefs, saved posts the
  viewer can't see, subcategories, and a retired cuisine. It then applies the migration and
  requires **identical** results for every viewer:
  - visible posts and every child table
  - 7 Discover variants
  - taste and trending
  - `can_view_content_of` for every pair, and `collaboration_status`

  It also requires `visible_posts(viewer)` to equal what RLS lets each viewer read.
- **The test proves it can fail:** removing the block rule, the private-account rule, the
  Co-Chef status rule, or the saved-post visibility filter each made it fail.
- Signed-out callers get nothing. Clients can't call `visible_posts` (permission denied).
- An independent read-only security review of the SQL, grants and `search_path` found **no
  issues**. It confirmed that `posts_select_visible` is the only select policy on posts, that
  likes and saves are read only for the caller's own rows, and that there are no count,
  ordering or timing leaks. Its two notes were addressed or added to the checklist:
  - clearing the shared token on sign-out (done)
  - checking the function owner after deploy (checklist)
- An independent quality review found no correctness bugs. Its test gaps, two performance
  hardenings (computing `auth.uid()` once per query, materializing `taste`), the Storage expiry
  format, and a pre-existing anonymity edge case (below) were all fixed.

## 5. Comment idempotency

- Every draft gets a random `client_request_id` (the same on every retry; editing the text,
  reply target or picture makes a new one).
- The database keeps one comment per author and key. A retry gets `comment already saved`
  even if the picture or rate-limit triggers would have refused it for another reason. The
  trigger fires first by name.
- Concurrent attempts: the unique index lets exactly one win; the other gets 23505 and the
  app reads the saved comment by key.
- Impersonation: RLS (`author_id = auth.uid()`) still applies. Keys can't be changed after
  posting (no UPDATE grant).
- Old apps send no key and are unaffected. A new app on a database without the column falls
  back to sending without it.
- **Anonymity fix:** after a failed send under your name, posting the same words anonymously
  is refused ("This may already be posted under your name…"). Otherwise the two could appear
  side by side and reveal who wrote the take. This gap existed before.
- The text-matching lookup from PR #16 is replaced.
- Tests: 10 DB tests (retries, replies, cross-author, impersonation, picture retries, at the
  hourly limit, old apps, no key changes, rollback) and app tests for the composer and API.
- **Not tested:** true parallel inserts. PGlite runs one connection, so this needs staging.

## 6. Expired-token fix

Production 401s were mostly one device sending about 60 requests in 27 seconds with an expired
token and no refresh in between. That's consistent with the device clock running behind, or
requests firing on wake: supabase-js decides when to refresh from the phone's clock.

- `src/lib/supabase/authRetry.ts`: a response that says the token is expired triggers one
  shared `refreshSession()` for the whole burst, and each request is resent once with the new
  token. That covers PostgREST 401 `JWT expired` and Storage 400/403 `"exp" claim timestamp
  check failed`.
- Not retried: other 401s, auth endpoints, and non-resendable bodies.
- A failed refresh returns the original response.
- The shared token is forgotten on sign-out or account switch.
- Writes are safe: the server refuses an expired token before running anything.
- Tests: 10 unit tests (burst sharing, single retry, other 401s and 400s, auth endpoints,
  failed refresh, sign-out).
- **Not tested:** on a device with a skewed clock.

## 7. Staging options and cost

From supabase.com/pricing and the branching and compute docs (2026-11-28). Production's settings
(1 GB-class `shared_buffers`, 60 connections) suggest Micro compute on a paid plan, but I
haven't confirmed the plan.

| Option | Cost | Good for | Limits |
| --- | --- | --- | --- |
| PGlite (in use) | $0 | Migration correctness, RLS equivalence, relative query cost | Not real Postgres networking, PostgREST or Supabase Auth; one connection; no load tests |
| Local Supabase CLI stack | $0 (needs Docker Desktop, not installed) | Real PostgREST, Auth and Storage; migrations and integration tests | Laptop performance; not representative for load |
| **Supabase branch** (Pro plan) | $0.01344/hour on Micro (about $0.32/day; delete after each session); not covered by the spend cap | **Load tests on the same compute class as production**, starting from migrations with synthetic seed data | Starts empty (good: no user data); Pro plan required; delete after use |
| Separate project | Free plan: $0 (2 active projects, Nano, pauses after a week idle). On Pro: about $10/month for Micro | Long-lived staging | Free/Nano is smaller than production (pessimistic results); Pro adds a monthly cost |

**Recommendation:** a Supabase branch created for each test session (synthetic data from
`tests/db/perf/seed.ts`, never production data), deleted afterwards. Expect well under $1 per
session. If the organization is on the Free plan, use a free second project instead (it will
under-report capacity). **Either one needs your approval**, since it creates a cloud resource.

## 8. Test results

- Typecheck and lint clean. Full suite: **626 passed**, 1 skipped (the on-demand perf
  script), across 81 suites (all app tests and all PGlite DB suites).
- New: `tests/db/discover-performance.test.ts` (7), `tests/db/comment-request-id.test.ts` (10),
  `src/lib/supabase/authRetry.test.ts` (10), comment API and composer tests.
- Not run: staged concurrent load, device tests, production plans.

## 9. Rollback

Scripts in `supabase/rollback/` (outside `migrations/`, so they never run by accident). Both
were tested in PGlite.

| Script | sha256 (first 16) | Effect |
| --- | --- | --- |
| `20261128000001_discover_performance.down.sql` | `4cf090b20cc54a70` | Restores the previous seven function definitions (copied verbatim from their original migrations) and drops `visible_posts`. Tested: every viewer gets the original results again. |
| `20261128000002_comment_request_id.down.sql` | `a42bfe005c7e7eaa` | Drops the trigger, index and column. Comments are kept. Tested. |

Run with `npx supabase db query --linked --file <script>`, only with your approval. After a
rollback, also mark the migration as reverted with
`npx supabase migration repair --status reverted <version>` so a later push doesn't think it's
still applied.

## 10. Production deployment checklist

**Status (2026-11-29):** PRs #16 and #17 merged; both migrations pushed at 07:12 UTC with the
owner's approval (hashes unchanged). Post-deploy read-only checks passed (definer, owner,
`search_path`, grants, comments objects, advisors: no errors, 5 new warnings as described in
PROGRESS.md). Owner's phone smoke test passed. First live means (one session): `discover_posts` 105 ms (13 calls), `taste_posts` 75 ms, `taste_topics` 49 ms, `trending_taxonomy` 17 ms; no app errors. Pending: acceptance-criteria comparison after a week of
traffic, app release, staged load test.

Baseline `pg_stat_statements` (cumulative since 2026-10-25, taken just before the push):
`discover_posts` 387–464 ms mean on the busiest shapes (4,253 and 1,374 calls),
`taste_posts` 1,476 ms (147), `taste_topics` 1,151 ms (131), `trending_taxonomy` 1,082 ms (217).
The same query ids are compared after deploy, using deltas.

**Before**
1. Approve these exact files (hashes above). Merge PR #16, then this branch's PR, after CI passes.
2. Read-only checks:
   - `migration list` shows only `20261128000001` and `20261128000002` pending
   - save a snapshot of `pg_stat_statements` for the Discover functions and of `db advisors`
3. Pick a quiet time. Check the last week's gateway logs first; traffic by hour hasn't been measured yet.

**Deploy the database (with your explicit yes)**
1. `npx supabase db push --linked`. Both migrations together, or `20261128000001` first and
   `20261128000002` after a check. Both are additive and quick: `create or replace` of 7
   functions, and one nullable column and index on 297 comments.
2. Read-only verification:
   - `pg_proc`: the four functions are `prosecdef = true`, owned by `postgres`, with
     `search_path=''`
   - `visible_posts` has no execute grant for `anon` or `authenticated`
   - the `comments` column, index and trigger exist
   - `db advisors`: no new errors (expect up to 4 new `authenticated_security_definer_function_executable` warnings, one per function that became definer)
3. Smoke test on your phone (current 1.1.0 build): Discover loads, Friends and Trending rows
   show, a comment posts. Old apps benefit right away: same function signatures.

**Release the app (separate approval)**
1. EAS build with PRs #16 and this one:
   - Discover limiter
   - request keys
   - expired-token retry
   - media error messages
2. TestFlight check, then App Store.

**Acceptance criteria (compare 7 days before and after, read-only)**
- No `statement timeout` lines in Postgres logs under normal use (baseline: 5 in one burst on
  2026-11-28).
- No 5xx on `discover_posts` or `POST /comments` (baseline: 4 in 7 days).
- `pg_stat_statements` mean, computed from snapshot deltas:

  | Query | Baseline | Target |
  | --- | --- | --- |
  | `discover_posts` | 387–467 ms | ≤ 150 ms |
  | `taste_posts` | 1,476 ms | ≤ 500 ms |
  | `taste_topics` | 1,151 ms | ≤ 300 ms |
  | `trending_taxonomy` | 1,082 ms | ≤ 250 ms |

- Zero duplicate comments with the same (author, key) (enforced by the index; check anyway).
- After the app release: 401 bursts followed by successful retries, not failed screens.
- Staged load test (when approved): at least 99% of comment submissions succeed at 25 and 50
  simulated users, with p95 latencies recorded.

**Rollback triggers:** any report of seeing a post you shouldn't (roll back `20261128000001`
right away), Discover errors above baseline, or comment insert errors above 1%.

## Local load test (2026-11-30)

Throwaway PostgreSQL 17.11 + PostgREST 16.6 on a Mac (M2), synthetic data only, pool of 10
(assumed), production's main Postgres settings. "Before" has no 20261128 migrations, "after" has
both. Each run is 40 s of people opening Discover about every 10 s, reading and posting comments.
Ranges show the two repeats. "Old" is today's app request pattern.

| Data, old app pattern | People | Discover p50 before → after | Discover p95 before → after | Opens with a failure before → after | Comments saved before → after |
| --- | --- | --- | --- | --- | --- |
| 100 people / 200 posts | 25 | 143–149 → 47–49 ms | 294–371 → 76–79 ms | 0 → 0 | all → all |
| 100 people / 200 posts | 100 | 5.8–6.8 s → 39–40 ms | 10.8–12.3 s → 88–106 ms | 70 of 460 → 0 of 915 | 486/489 → 894/894 |
| Same, background-priority CPU | 25 | 8.3–8.6 s → 285–355 ms | 12.1–12.3 → 0.8–1.4 s | 16 of 95 → 0 of 213 | 95/95 → 220/220 |
| Same, background-priority CPU | 50 | 11.9–12.2 → 1.6–2.0 s | 18.5–19.2 → 4.8–4.9 s | 119 of 136 → 0 of 324 | 59/75 → 356/356 |
| 2,000 people / 10,000 posts | 25 | 12.9 s (one run) → 261–275 ms | 20.3 s (one run) → 449–538 ms | 42 of 42 → 0 of 211 | 4/7 → 221/221 |
| 2,000 people / 10,000 posts | 50 | 10.0 s → 0.7–0.8 s | 18.3–20.4 → 2.7–8.2 s | 209 of 209 → 1 of 343 | 1/20 → 381/381 |
| 2,000 people / 10,000 posts | 100 | 10.0 s → 7.5–9.4 s | 16.4–17.7 → 12.1–14.2 s | 523 of 523 → 133 of 382 | 5/15 → 363/371 |

- **Criterion met:** at 25 and 50 people on "after", every comment saved in every dataset and both
  app patterns, once the rate-limit artefact below was removed. **Not met at 100 people / 10,000
  posts:** old pattern 200/203 and 163/168 (97.0%), new pattern 195/200 (97.5%) and 200/202.
- **Privacy:** 1,449,467 returned rows checked against unmigrated RLS in valid runs: 0 leaks. A
  control that swaps people's permissions reported leaks, so the check can fail. No acknowledged
  comment was lost, and there were no duplicate bodies.
- **Client limiter (PR #16, "new" pattern):** no clear benefit on "after". At 50 people on the big
  data its p95 was 7.9–9.1 s (old 2.7–8.2 s); on the slow CPU it was better (one valid clean run:
  p50 0.9 s, p95 2.5 s).
- **Next bottleneck:** `discover_posts` by total time, then `taste_posts` on large data.
- **Duplicate comments, true parallel HTTP:** same key 10 at once × 300: one row every time; lost
  response then retry: 200/200 one row; impersonation 20/20 refused; counters right on 60/60 posts;
  0 deadlocks. Controls: no key (1.1.0 app) duplicated 20/20; unique index removed duplicated 30/30.

Discarded: the first full matrix and every run where the Mac slept (10 in the main run, 10 in the
rerun). The first slow-CPU runs hit the app's own 60-comments-an-hour limit, because 100 fake people
kept commenting across runs; they were rerun with the test's comments cleared. Two cells have one
valid run: big/25/old/before, and slow-CPU/50/new/after in the clean rerun.

Limits: not Supabase's hardware, network, pooler or PostgREST version (production: 14.18); no Auth,
Storage or Realtime; suggested people and the feed weren't simulated. The load generator shared the
Mac. Use it as a before/after comparison, not a capacity promise.
