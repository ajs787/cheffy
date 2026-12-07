# Cheffy release checklist

Reusable steps for every App Store update. The 1.0 launch lists
([APP_STORE_SUBMISSION_CHECKLIST.md](APP_STORE_SUBMISSION_CHECKLIST.md),
[APP_REVIEW_CHECKLIST.md](APP_REVIEW_CHECKLIST.md)) cover first-time setup. This page covers
updates. The `/cheffy-release-check` skill runs part 1 automatically.

**(Owner)** marks steps only the owner does. Claude never submits to App Store Review.

## 1. Before building

- [ ] **Source:** `main` is up to date with `origin/main` and the working tree is clean. Every PR
      for the release is merged.
- [ ] **Checks:** `npm run check` passes (typecheck, lint, app and database tests).
- [ ] **Dependencies:** `npx expo install --check` lists nothing new compared with the last
      release. Patch updates are left for their own device-tested release.
- [ ] **Database:** `npx supabase migration list --linked` shows nothing pending. The build never
      depends on a migration that isn't live.
- [ ] **Old app versions:** live migrations are additive, so the previous App Store version
      keeps working.
- [ ] **Advisors:** `npx supabase db advisors --linked --type all` shows 0 errors and no
      unexplained new warnings.
- [ ] **Native changes:** if `package.json` native modules, `app.json` plugins or `eas.json`
      changed since the last build, the change was tried in a development or TestFlight build.
- [ ] **Secrets:** no `.env`, `.p8`, `.p12`, provisioning or key files tracked. Only
      `EXPO_PUBLIC_SUPABASE_URL` and the publishable key are public.
- [ ] **Switches:** `public.app_config`, read read-only, matches the release notes (for example
      `anonymous_takes.mode`, `community_ratings.enabled`, `streaks.enabled`,
      `invites.onboarding_enabled`).
- [ ] **Version:** `app.json` `version` is bumped (patch for fixes, minor for new features). The
      build number comes from EAS (`autoIncrement`, remote source).
- [ ] **Release notes:** a PROGRESS.md section lists what's in the build, plus a draft
      "What's New".

## 2. Build and upload (only when the owner asks)

- [ ] `npx -y eas-cli@latest build --platform ios --profile production --non-interactive --no-wait`
- [ ] When it finishes:
      `npx -y eas-cli@latest submit --platform ios --profile production --id <build-id> --non-interactive`.
      This uploads to App Store Connect for TestFlight. It does **not** submit for review.
- [ ] Record the build id, version, build number and commit in PROGRESS.md.

## 3. Test on a phone (Owner)

- [ ] Install from TestFlight. Do a fresh launch and stay signed in.
- [ ] Every new feature in the release notes works. Use the "To verify on a phone" lists in
      [SOCIAL_FEATURES_IMPLEMENTATION.md](SOCIAL_FEATURES_IMPLEMENTATION.md).
- [ ] Core flows still work: sign in, feed, post a creation with photos, like (and anonymous
      like), comment (text, @mention, photo, sticker, anonymous take), follow, profile, Discover,
      search, notifications and push.
- [ ] Safety flows: report a post, block someone (use a test account, never a real
      customer's), and check that account deletion is still reachable in Settings.
- [ ] Anything wrong becomes a fix PR and a new build before review.

## 4. Submit (Owner)

- [ ] In App Store Connect, create the version if needed, attach the build and paste
      "What's New".
- [ ] Review notes: the reviewer demo account is entered in App Store Connect only, never in the
      repo.
- [ ] Screenshots and metadata still match the app (update them if a screen changed a lot).
- [ ] Submit for review.

## 5. After release

- [ ] Watch the Supabase logs and advisors for a few days (read-only checks).
- [ ] Mark verified features COMPLETE AND VERIFIED in SOCIAL_FEATURES_IMPLEMENTATION.md.
- [ ] If a feature misbehaves, its `app_config` switch turns it off without an update. That is
      a production write, so it needs the owner's yes.

## Current release: 1.2.0 (build 19)

| Step | Status |
| --- | --- |
| 1. Before building | Done 2026-12-05: 720 tests, 42/42 migrations live, 0 advisor errors, no native changes since build 18 |
| 2. Build and upload | Done 2026-12-06: EAS build `cd142389`, uploaded for TestFlight |
| 3. Test on a phone | Not done (owner) |
| 4. Submit | Not done (owner) |
| 5. After release | — |

**Draft "What's New":** Rate the look of other chefs' dishes, keep a weekly cooking streak,
crop your profile photo, and invite friends to cook with you. Adding a photo to a comment is
now one tap.
