# Community ratings ("Rate the look")

Status: **IMPLEMENTED BUT NOT FULLY VERIFIED.** Branch `community-ratings`. Migration
`20261205000001_community_ratings` is **not pushed**. Not yet tried on a device.

## What it is

Every published creation can now have two separate ratings:

| | Creator rating | Community rating |
| --- | --- | --- |
| Who | The creator (`posts.rating`). Co-creators keep their own in `post_evaluations`. | Anyone else who can see the post. |
| What | How it turned out, tasted and all. | **How it looks.** Most people only see the photo, so every community rating is a look rating. |
| Where shown | The rating ring at the top of the post, rankings, feed cards (unchanged). | A "The look · community" panel on the post screen only. Feed cards stay as they are. |

The two are never mixed, and nothing here reads or changes creator or co-creator ratings.

A self-reported "I tasted it" rating is not built. If it's added later, it gets its own column
and its own totals, so it's never averaged together with look ratings.

## Rules (enforced in Postgres)

- **Scale:** 0–10, one decimal place (the server rounds), using the existing `RatingInput`.
- **Who can rate:** signed in, not suspended, and the post is published and visible under the
  creator's normal rules (`can_view_post`: blocks both ways, private accounts, followers-only).
  - The creator can't rate their own post.
  - Co-creators, invited or accepted, can't add a community rating. Being invited removes one
    they gave earlier, so nobody is counted twice.
- **One rating per person per post:** the primary key `(post_id, user_id)`. Rating again
  replaces it. A retry or double tap can't create a second rating.
- **Removing:** always allowed for your own rating, even after losing the right to rate
  (suspension, a post made private).
- **Blocks:** a block removes both people's ratings of each other's posts and stops new ones.
- **Drafts, removed and deleted posts:** can't be rated. Deleting a post deletes its ratings.

## Display

- **0 ratings:** "Be the first to rate the look". Creators see nothing until someone rates.
- **1–2 ratings:** "1 rating · average from 3". There's no average yet.
- **3 or more ratings:** "8.6 · 12 ratings". The count is always shown.
- The minimum of 3 is enforced by the server (`community_rating_min_count()`): below it, the
  average is never sent. One person's score can't be shown as consensus or read off an
  "average".
- Your own rating shows on the button ("Your rating: 8.7"). Nobody else's individual score or
  identity is ever returned.

## Privacy

- The `community_ratings` and `community_rating_totals` tables have RLS on, no policies and no
  client grants. All access goes through three `security definer` RPCs:
  - `community_rating_summary(p_post)` returns the count, the average (from 3 ratings), my
    rating and can_rate.
  - `rate_post(p_post, p_rating)`.
  - `unrate_post(p_post)`.
- **Notifications are anonymous:** "A chef rated the look of your Lemon Tart" in the push, and
  "The community rated the look of …" in Activity.
  - If raters were named, the creator could compare the average before and after a
    notification and work out that person's score.
  - Even anonymous, a change in the average can show what score a new rating had, just not
    who gave it. The rating sheet doesn't promise more than that.
- **Abuse:** ratings carry no text and no identity, so there's nothing to report on a rating
  itself. People can still be reported and blocked as before, and a block removes their
  ratings.

## Notifications

- One notification per post for its creator.
  - While it's unread, further ratings only move it to the top. That's an update, so there's
    no extra push.
  - Within an hour of the last one, nothing new is sent, even if it was read.
  - Removing a rating doesn't withdraw it. Rate/unrate loops can't produce a stream of pushes.
- Push follows the existing **Likes** switch, now labelled "Likes & ratings". There's no new
  settings column.
- The score is never in a notification.
- **Older apps:** 1.0 and 1.1 already skip notifications that have no named sender and no
  anonymous comment, so they don't list these. They still get the push text, which comes from
  the server.

## Switches (`app_config`, any value other than `true` = off)

| Key | Default | Effect when off |
| --- | --- | --- |
| `community_ratings.enabled` | on | The panel disappears, the summary returns nothing, rating is refused. Existing ratings are kept. |
| `community_ratings.notify_enabled` | on | No new rating notifications. |

Before the migration is pushed, the app gets "function not found" and hides the panel. Other
errors are retried as usual.

## Performance

- Totals come from a trigger (an atomic upsert on insert, an in-place update on change or
  delete). An average never scans ratings.
- One small RPC per post screen. Nothing is added to feed queries.
- An index on `community_ratings (user_id)` (the block cleanup and "what I rated"). The
  per-post lookup uses the primary key.
- Concurrent first ratings: the counts are atomic, and the notification trigger takes a
  per-post advisory lock, so two simultaneous raters can't create two notifications.

## Files

- `supabase/migrations/20261205000001_community_ratings.sql`
- `tests/db/community-ratings.test.ts` (24 cases)
- `src/features/community-ratings/`: `api.ts`, `mappers.ts`, `format.ts`, `hooks.ts`,
  `components/CommunityRatingPanel.tsx`, and tests
- `src/features/posts/components/PostDetailHeader.tsx`: renders the panel
- `src/app/(app)/post/[id].tsx`: pull-to-refresh includes it
- `src/features/activity/api.ts`: the `community_rating` type
- `src/features/activity/components/NotificationSettings.tsx`: the label
- `src/features/social/hooks.ts`: refreshes after a block
- `src/components/ui/RatingInput.tsx`: typed scores commit as they're typed. This also fixes
  the co-creator rating sheet, where Save could keep the old score if tapped with the keyboard
  up.

## Not done / open

- A "tasted it" rating (deliberately left out of the MVP).
- Co-creators aren't notified, only the creator. A co-creator's block doesn't remove ratings
  on a shared post (the creator's block does).
- No moderation view of ratings.
- Not checked on a device: the panel layout at large text sizes, the slider inside the sheet,
  typing a score with the decimal pad, and the push.
