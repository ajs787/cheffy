# Music on posts: feasibility report (Phase F)

Status: **research only.** Nothing is built and nothing ships without the owner's approval.
Researched 2026-12-06. Vendor terms change, so confirm each one before signing anything.
None of this is legal advice. Have a music-licensing lawyer review any agreement.

## The short answer

Letting people put popular songs (Apple Music or Spotify tracks) on their posts **isn't
possible legally with the tools available to a small app.** Both services' developer terms
forbid pairing their music with photos or video. The big apps do it through direct deals with
labels and publishers, which are out of reach at Cheffy's size.

**What is feasible** is a **licensed production-music catalog**: original, royalty-cleared
tracks from a provider that holds all the rights, offered through a partner API (Epidemic
Sound, Soundstripe, Feed.fm). It means a business agreement, a new native audio dependency
and an app build. The music would be pleasant background tracks, not chart hits.

**Recommendation:** don't build music now. If you want it, the next step is a conversation,
not code:
1. Ask Epidemic Sound and Feed.fm for partner pricing and terms for a photo-based food app
   with roughly 1,000 users.
2. Decide whether the cost is worth it.

Doing this after the move to Cheffy LLC means the agreement is in the company's name.

## Why "add a song" doesn't work with Apple Music or Spotify

Cheffy posts are photos. A song playing over a photo is still "synchronization", that is,
music paired with visual content, and synchronization needs its own license from the rights
holders.

| Option | What the terms say | Verdict |
| --- | --- | --- |
| **Apple MusicKit** | The Apple Developer Program License Agreement says MusicKit content can't be synchronized with other content, and end users can't upload it. App Review Guideline 4.5.2 says making audio/video for social sharing needs the rights holders' permission (sync or adaptation rights), and that MusicKit isn't a substitute for those licenses. | **Not allowed** |
| **Spotify Web API / SDK** | The Spotify Developer Policy (effective 15 May 2025) lists "synchronizing any sound recordings with any visual media, including … slideshow, video" as a prohibited use. | **Not allowed** |
| **"Now playing" link only** | A post could show a tappable "Song: …" that opens Apple Music or Spotify, with no audio in Cheffy. That's a link, not synchronization. It still needs each service's branding and linking rules checked. | **Possible, low value**. Not "music on posts" |
| **Direct label and publisher licenses** | How TikTok and Instagram do it. Multi-party negotiations, large minimum guarantees, rights tracking per territory. | **Not realistic** at this scale |

## Licensed production-music providers

These companies own (or fully control) their catalogs and license them for use inside apps,
including user posts.

| Provider | What it offers | How you get it | Notes |
| --- | --- | --- | --- |
| **Epidemic Sound: Partner API / Soundtrack API** | 55,000+ tracks, 250,000+ sound effects. Says it owns all rights; tracks are "safelisted" so platforms like YouTube and TikTok don't flag them. Aimed at UGC platforms. Users don't need their own account. | Partnership agreement (not self-serve), plus a Partner API Services Agreement and Acceptable Use Policy (rate limits, caching). | Strongest fit for "pick a track for my post". Pricing not published. |
| **Soundstripe API** | Catalog API. The platform licenses each end user, who must accept Soundstripe's terms. Downloads count against the platform's plan. | API access on a higher business tier; integration pricing negotiated. 30-day trial key with watermarked files. | Terms bar some content types. Per-download model may not suit people browsing many tracks. |
| **Feed.fm: Feed Clips** | A licensed clip catalog for short-form UGC: pick a section of a track, signed URLs, caching up to 24 hours. Feed.fm handles licensing and royalty reporting from play events. | Business agreement. | Built for exactly this case. Some of its pages are old, so confirm current terms. |
| AI-generated music (Mubert and others) | Generated tracks with commercial rights claimed. | API plans. | Rights depend on how the model was trained. Needs legal review. Not recommended for a first version. |

## What building it would involve (if approved later)

- **Product:**
  - An optional "Add music" step in Create.
  - Search or mood browse ("Cozy", "Brunch", "Late night").
  - Choose a 15–30 second section.
  - Playback on the post screen. Muted by default in the feed, or not in the feed at all, to
    keep it calm.
  - A visible song or artist credit.
- **App:**
  - A new native dependency (`expo-audio`, via `npx expo install`).
  - A development build, a TestFlight build and real-device checks. Expo Go doesn't prove
    audio behaviour.
  - Respecting the silent switch, background audio and interruptions; no autoplay with sound.
- **Server:**
  - A `post_music` table (provider track id, start offset, duration). Never the audio files.
  - The provider's signed URLs fetched by an Edge Function holding the partner key. The key
    is server-side only, never in `EXPO_PUBLIC_*`.
  - Play events reported to the provider if the contract requires it.
  - The same visibility rules as the post (`can_view_post`).
- **Separable:** its own migration and an `app_config` switch, so it can be turned off
  instantly if a licence lapses. Posts keep working without music.
- **Ending the deal:** if the provider agreement ends, music has to stop playing everywhere.
  The design must let it be switched off server-side without breaking old posts.
- **App Store:** the App Privacy answers may change (play analytics shared with the
  provider), and the review notes should mention the licence.

## Costs and risks

- **Cost:** unknown until a provider quotes. Expect a minimum fee or a per-user or per-play
  model. No paid resource should be created without the owner's approval and a written quote.
- **Legal:** the contract defines what users may do (for example, whether a post with music
  can be shared off Cheffy, and in which territories). Have it reviewed.
- **Product:** music may not fit a calm cooking diary. Food photos don't need sound, and
  autoplay would make the feed louder. A light first test could be music only on the post
  screen, tap to play.

## Sources

- Apple Developer Program License Agreement (MusicKit content restrictions):
  https://developer.apple.com/support/terms/apple-developer-program-license-agreement/
- App Review Guidelines (4.5.2 Apple Music; 3.2.2):
  https://developer.apple.com/app-store/review/guidelines/
- Apple Developer Forums, MusicKit synchronization questions:
  https://developer.apple.com/forums/thread/111961 and
  https://developer.apple.com/forums/thread/114150
- Spotify Developer Policy: https://developer.spotify.com/policy/
- Spotify Developer Terms: https://developer.spotify.com/terms
- Epidemic Sound developers: https://developers.epidemicsound.com/docs/ and
  https://www.epidemicsound.com/business/developers/
- Soundstripe API terms: https://www.soundstripe.com/api-terms-of-use
- Soundstripe, music licensing for apps: https://www.soundstripe.com/blogs/music-licensing-for-apps
- Feed.fm, licensed song clips for UGC apps:
  https://www.feed.fm/music-api-for-licensed-song-clips-in-ugc-apps
