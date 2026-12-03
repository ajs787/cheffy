# Comment photos and stickers: investigation and test report (Phase A)

2026-11-28 · branch `comment-reliability`

## Status

| Status | Item |
| --- | --- |
| COMPLETE AND VERIFIED (data) | Where the pipeline fails: before any network request, on the phone |
| IMPLEMENTED BUT NOT FULLY VERIFIED | A separate error and message for on-phone preparation failures |
| BLOCKED | Reproducing the failure and the end-to-end tests: need a real iPhone with a build that has `expo-paste-input` (Xcode isn't installed on this Mac, and the Simulator has no personal stickers) |

## What production shows (read-only)

- `comment_uploads`: **0 rows ever**. Comments with media: **0**.
- Storage logs, 7 days: **0** requests touching the `comment-media` bucket.
- Gateway logs, 7 days: **0** calls to the `comment-media` Edge Function and no 4xx/5xx from
  it. Build 16 (1.1.0, which has the feature) made about 6,700 requests in that time.
- `comment-media` is deployed and active (v1, JWT verification on).
- No comment body contains U+FFFC (the placeholder iOS inserts when a text field drops a
  sticker), so stickers aren't being silently pasted into the text either.
- PROGRESS.md (2026-10-29) records that sticker insertion, photo picking, the viewer and the
  upload were **never verified on a device**.

**Conclusion:** no media comment has ever reached the server. Either nobody has tried it on
build 16 in the last 7 days, or attempts fail on the phone before the upload request is made.
The server path (Edge Function → Storage → `comment_uploads` → comment insert) has never run
in production.

## The pipeline, step by step

| Step | Where | Verified |
| --- | --- | --- |
| Pick photo (PHPicker) | `CommentComposer.choosePhoto` | unit-tested UI only |
| Keyboard sticker | `StickerAwareInput` (expo-paste-input, iOS) | no (device needed) |
| Paste from clipboard | `media.imageFromClipboard` | no (device needed) |
| Preview / remove / replace | `CommentComposer` | unit tests |
| Resize + re-encode (JPEG photo, PNG sticker) | `media.prepareMedia` (expo-image-manipulator) | **no: prime suspect, it is the last step before the network** |
| Upload | `comment-media` Edge Function | no traffic ever |
| Byte checks (JPEG/PNG/WebP signatures, sizes, per-hour cap) | `_shared/imageInfo.ts` | DB/unit tests |
| Link to comment | `comments.media_upload_id` trigger | PGlite tests |
| Render | `CommentMediaView` | unit tests |

## Changes in this branch

- `MediaPrepareError`: if resizing or re-encoding fails on the phone, the comment shows
  "Couldn't get that picture ready to send. Try another one. Your comment is still here."
  instead of the generic error, and logs the stage, kind and cause (`console.warn`) for a
  device bug report.
- A 401 from the media function now says the session expired, instead of a generic failure.

## Device test plan (needs you and a dev or TestFlight build)

Use a second, non-customer account for cross-account checks.

1. Choose Photo → preview → send: text + photo, then photo only.
2. Keyboard sticker (personal sticker, then Memoji/Genmoji) → preview → send.
3. Copy a sticker → Paste Sticker or Image → send.
4. Reply with a sticker.
5. Remove and replace before sending.
6. Airplane mode mid-send → error, draft kept → retry → posted once.
7. Kill and reopen the app, open from the second account: media still shows.

For any failure, note the toast text and the step. `Couldn't get that picture ready…` means
on-phone preparation. Anything else will now show up in the server logs, which can be
checked read-only.

## Not changed

Storage policies, bucket privacy, RLS, the Edge Function and the upload limits are
unchanged. The audit found no weakness in them, and no request ever reached them.

## Root cause found (2026-12-03, branch `comment-media-upload-fix`)

**Owner's TestFlight test (1.1.1, build 17):** a photo from the library and a keyboard sticker
both fail with "Couldn't post your comment. Your draft is still here."

**Production (read-only, 24 h of gateway logs):** no `/functions/v1/` request at all and no failed
POST, so the phone gave up before sending anything. It wasn't a picture-preparation failure
either, since that shows a different message.

**Cause:** since Expo SDK 58 the global `fetch` is Expo's (`expo/src/winter/runtime.native.ts`). Its
multipart encoder (`expo/src/winter/fetch/convertFormData.ts`) refuses React Native's
`{ uri, name, type }` file parts with "Unsupported FormDataPart implementation". `uploadMedia`
built the upload that way, so `functions.invoke` failed locally and the generic message appeared.
Post photos and avatars don't use multipart: they send `File.arrayBuffer()` to Storage, which is
why they still work.

**Fix:**
- The two files are appended as expo-file-system `File`s, which implement `Blob` and are read as
  bytes (`uploadForm` in `src/features/comments/media.ts`).
- A failure with no server response now rethrows its cause and logs it. A timeout shows the
  timeout message instead of the generic one.
- `classifyError` recognises Expo fetch's "fetch failed: …" errors as offline/unreachable. This
  applies app-wide: before, every connection failure in 1.1.x fell through to the generic message.

**Checks:**
- `npm run check` passes: 631 tests, 1 skipped.
- New tests run Expo's real encoder:
  - the new body has both files as named parts with the right content type (photo JPEG, sticker PNG)
  - the old `{ uri }` form is refused with the exact error
  - a timeout reaches the user as a timeout
  - Expo fetch errors classify as offline/unreachable
- Deno 2.5 (the Edge runtime) parses a body in Expo's exact format: both parts are `File`s with
  the right bytes.
- Quality review: 2 findings, both addressed. Error messages were fixed. The test keeps a small
  stand-in for the app's FormData, because Expo's patched one doesn't iterate under Jest.

**Not verified yet:**
- The full path on a phone. That needs a new build with this fix, then the photo, sticker,
  media-only, reply and second-account checks above.
- The Edge Function and Storage policies have never received a real request in production, so the
  first device test is also their first live test.
