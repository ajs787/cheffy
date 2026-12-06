# Cheffy social features: implementation status

As of 2026-12-06. Details, test lists and reviewer findings for each phase are in
[PROGRESS.md](PROGRESS.md). This page is the summary.

**Status labels**
- **COMPLETE AND VERIFIED:** built, live, and checked on a real device (or, for research,
  delivered).
- **IMPLEMENTED BUT NOT FULLY VERIFIED:** built, tested automatically, live in the database
  and in a TestFlight build, but not yet checked on a phone.
- **BLOCKED:** can't go further without an outside decision, account or resource.
- **NOT STARTED:** no work done.

## Summary

| Phase | Feature | Status | PR | Database | In build |
| --- | --- | --- | --- | --- | --- |
| A | Comment reliability, photo and sticker comments | COMPLETE AND VERIFIED | #16, #17, #20 | Live 2026-11-29 | 1.1.1 (18) |
| A | Load tests at 5–50 users | BLOCKED (no staging project) | — | — | — |
| B | Profile photo cropping | IMPLEMENTED BUT NOT FULLY VERIFIED | #21 | None needed | 1.2.0 (19) |
| C | Friend-invitation onboarding | IMPLEMENTED BUT NOT FULLY VERIFIED | #22 | Live 2026-12-05 | 1.2.0 (19) |
| D | Community ratings, "Rate the look" | IMPLEMENTED BUT NOT FULLY VERIFIED | #23 | Live 2026-12-05 | 1.2.0 (19) |
| E | Weekly cooking streak | IMPLEMENTED BUT NOT FULLY VERIFIED | #24 | Live 2026-12-05 | 1.2.0 (19) |
| F | Music on posts (feasibility) | COMPLETE AND VERIFIED (research only) | #26 | — | — |
| F | Music on posts (feature) | NOT STARTED (recommended to wait) | — | — | — |
| — | Comment photo button opens Photos directly | IMPLEMENTED BUT NOT FULLY VERIFIED | #25 | None needed | 1.2.0 (19) |

Every database change was pushed to production only after the owner's explicit yes. Each new
feature with a database side has an `app_config` switch, so it can be turned off without an
app update.

## Phase A: comment reliability and media

- **Done:** Discover sends at most 3 requests at once. The heavy Discover queries were rebuilt
  (for example `taste_posts` from about 1.5 s to 75 ms live). Comments carry a request key, so
  a retry never posts twice. Photo and sticker comments were fixed (Expo fetch upload).
- **Verified:** the owner's phone smoke test after the deploy, and photo and sticker comments
  in TestFlight build 18.
- **Blocked:** load tests need a staging Supabase project or branch. That's a paid or extra
  resource, which needs the owner's approval.

## Phase B: profile photo cropping

- **Done:** a full-screen "Move and Scale" step after picking a photo: pinch, drag, double-tap
  to reset, and VoiceOver zoom. The old photo stays until the new one uploads.
- **To verify on a phone:** gestures; that the saved circle matches the framing (portrait,
  landscape, panorama, screenshot, HEIC); Cancel; a failed upload keeping the old photo; the
  new photo on profile, posts, comments and notifications.

## Phase C: friend-invitation onboarding

- **Done:**
  - A one-time welcome step after profile setup with Invite Friends, Text a friend and Invite
    from contacts.
  - "Invited you" with the inviter and Follow, or code entry.
  - Honest counting: only sends iOS confirms count.
  - Private growth events for measurement.
  - An Invite button on your own profile.
  - Switch: `invites.onboarding_enabled`.
- **To verify on a phone:** the step after a real sign-up; share and text counting; the inviter
  row after a real redemption; code entry; small phones.
- **Not built:** deferred deep links, an "a friend joined" notification, contact matching.
- **Owner request: "invite 3 friends to unlock Following": BLOCKED.** App Store Review
  Guideline 3.2.2(vi) forbids requiring actions like this to unlock features, so it would
  likely be rejected. Alternatives that keep the push without a lock:
  - an empty Following page that invites people to fill it;
  - a perk for inviting;
  - a nudge after posting.
  This waits on the owner's choice.

## Phase D: community ratings

- **Done:**
  - Others can give a published creation a 0–10 score for its look. It's separate from the
    creator's own rating.
  - The average only appears from 3 ratings.
  - Raters are never named in notifications.
  - Blocks, private accounts, suspensions and co-creators are enforced in Postgres.
  - Switches: `community_ratings.enabled`, `community_ratings.notify_enabled`.
- **To verify on a phone:** the panel at large text and on small phones; slider and typing in
  the sheet; the notification and push.
- **Not built:** a "tasted it" rating, notifying co-creators, a moderation view of ratings.

## Phase E: weekly cooking streak

- **Done:**
  - A week counts when you post at least one published creation (Monday–Sunday, your time
    zone). The streak never ends mid-week.
  - Shown only on your own profile ("3-week cooking streak", from 2 weeks), plus one line in
    the save confirmation when a post makes the week count.
  - Computed on demand, with no stored table. Switch: `streaks.enabled`.
- **To verify on a phone:** the profile line, the save confirmation line, and a time zone
  change.

## Phase F: music

- **Done:** [MUSIC_FEASIBILITY_REPORT.md](MUSIC_FEASIBILITY_REPORT.md).
  - Apple Music and Spotify are ruled out: their terms forbid syncing songs with photos or
    slideshows.
  - The feasible path is a licensed production-music partner (Epidemic Sound, Soundstripe or
    Feed.fm). It needs a business contract and a quote.
- **Recommendation:** don't build yet. Get quotes after the move to Cheffy LLC.

## Other owner requests (2026-12-05)

| Request | Status | What it needs |
| --- | --- | --- |
| Comment photo button opens Photos, stickers from the keyboard | IMPLEMENTED BUT NOT FULLY VERIFIED | A phone check in build 19 |
| Move the Apple developer account to Cheffy LLC | NOT STARTED (owner action) | A D-U-N-S number, then an individual-to-organization request to Apple. Then update the privacy policy and terms to name Cheffy LLC |
| Cheffy Plus subscription | NOT STARTED | The owner's choice of what's included and the price. Apple's Paid Apps Agreement (easier after the LLC move). Then StoreKit subscriptions, a development/TestFlight build and server-side entitlement checks |
| Invite 3 friends to unlock Following | BLOCKED | See Phase C: likely App Store rejection; choose an alternative |

## Next steps

1. **Owner:** test build 19 on a phone (Phases B–E and the photo button). Each item that passes
   becomes COMPLETE AND VERIFIED here.
2. **Owner:** submit 1.2.0 to App Store Review when satisfied (see
   [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md)).
3. **Owner decisions:** Cheffy Plus scope and price; the invite nudge; starting the LLC move.
