# Invitation flow guide (Phase C)

How Cheffy's friend invitations work, what's verified, and what isn't.
Branch `invite-onboarding`, migration `20261203000001_invite_onboarding` (**not pushed**).

## What a new member sees

1. Sign up, confirm email, set up the profile (unchanged; nothing interrupts it).
2. **Welcome step, once** (`src/app/(app)/welcome.tsx`), straight after "Start cooking":
   - "Good food is better with friends." / "Invite your people to see what everyone’s cooking."
   - Progress dots: "0 of 3 invites", "1 of 3 invites" … "3 of 3 invites".
   - **Invite Friends**: the system share sheet (Messages, WhatsApp, Instagram, Mail…).
   - **Text a friend**: a prefilled iMessage/SMS with no recipient; they choose who gets it. Shown only when the phone can text.
   - **Invite from contacts**: the existing contacts screen. Contacts are read on the phone, never uploaded, and the person sends each text.
   - **Invited you**: if they joined with a friend's code, that friend appears with a Follow button. Nobody is followed automatically.
   - Otherwise: "Got an invite code from a friend?" opens code entry, so attribution works after an App Store install.
   - **Find friends on Cheffy** goes to Find Friends. **Maybe Later** (or **Continue** after an invite) goes to the app.
3. The step is never shown again. It's triggered only by creating a profile in this session; if the app closes first, it's skipped rather than forced later.

## Re-entry points

| Where | What |
| --- | --- |
| Profile tab (your own) | Invite button (person-plus icon) next to Settings, opens Invite friends |
| Settings | "Find friends" and "Invite friends" rows (existing) |
| Home, Following, when you follow nobody | "Find your friends" banner with Search and Invite (existing) |
| Empty states | Home, Discover and Friends' Rankings empty states link to Find Friends (existing) |
| Find Friends | "Invited you" at the top until followed, then suggestions, then the invite card |

## Honest counting

- An invite counts only when iOS reports it **sent**:
  - Share sheet: `sharedAction`, but **not** Copy, Print, Save to Files, Reading List, Photos, Assign to Contact or Markup (`isSentShare`).
  - Text / contacts: `expo-sms` result `sent`.
- Opening the sheet or composer, cancelling, or copying never counts.
- The "N of 3" count is per account, on this phone (AsyncStorage). It is not a server number.
- Android doesn't say which app was chosen, so any completed share counts there.

## Links and attribution

- An invite message contains a download link, `https://cheffy.me/invite/CODE`, the **code itself**, and the inviter's profile link. Contact invites now include the code too; before, they didn't.
- With Cheffy installed, `cheffy.me/invite/CODE` opens the app (Universal Links, verified on a phone 2026-10-22). The code is saved and redeemed once the person has a new, verified account with a profile.
- Without Cheffy, the web page shows the code and links to the App Store.
- **No deferred deep linking.** The code does not survive an App Store install by itself. The person types it, either on the welcome step or under Invite friends (accounts under 14 days old). This is stated honestly in the app; the Find Friends card used to imply otherwise and was corrected.
- Redemption rules are server-side and unchanged (`redeem_invite_code`): new account (≤ 14 days), verified email, complete profile, no self, repeat, reverse or blocked referrals.

## Privacy and security

- No address book upload and no contact matching. Nobody is messaged automatically.
- `my_inviter()` tells only the referred person who invited them (it was their code). It returns nothing if either has blocked the other, or if the inviter is suspended or banned. The profile is then read through normal RLS.
- `growth_events` is private:
  - no client can read, write or delete it;
  - rows come only through `log_growth_event`, as the caller, with known event and method names;
  - more than 60 events in an hour are dropped;
  - rows are deleted with the account.
- No message text, phone numbers, contacts or codes are logged.

## Turning it off

- Server switch, no app release needed. Turn off the welcome step:
  ```sql
  update public.app_config set value = 'false' where key = 'invites.onboarding_enabled';
  ```
  Turn it back on with `'true'`. Changing it is a production write, so it needs the owner's yes.
- Until the migration is pushed, the switch reads as off: the welcome step doesn't appear, the inviter row is hidden, and event logging fails quietly. The rest (honest counting, the code in contact invites, the profile Invite button, the corrected copy) works without it.

## Measuring (owner, read-only SQL)

The database already knows the events it can observe, so those are counted from their own tables, not from client logs:

```sql
-- Funnel, last 30 days
select event, method, count(*) as events, count(distinct user_id) as people
from public.growth_events
where created_at > now() - interval '30 days'
group by event, method order by event, method;

-- Attributed sign-ups (verified referrals), last 30 days
select count(*) from public.referrals where created_at > now() - interval '30 days';

-- New members' first follow and first interaction (likes or comments), by sign-up week
select date_trunc('week', p.created_at) as week,
       count(*) as joined,
       count(*) filter (where exists (select 1 from public.follows f where f.follower_id = p.id)) as followed_someone,
       count(*) filter (where exists (select 1 from public.likes l where l.user_id = p.id)
                           or exists (select 1 from public.comments c where c.author_id = p.id)) as interacted
from public.profiles p
where p.created_at > now() - interval '90 days'
group by 1 order by 1;
```

`referral_link_opened` is logged only for people who were, or later became, signed in on that phone. Opens by people who never sign up aren't counted.

## Verification

- Automated:
  - `tests/db/invite-onboarding.test.ts`, 8 cases: the switch, event privacy and validation, the hourly cap, `my_inviter` for the referred person only, and hiding after a block either way, a suspension or a ban;
  - `src/features/invite/invites.test.ts`: the progress label and honest share detection;
  - `npm run check` passes.
- **Not verified on a device yet:**
  - the welcome step appearing once after a real sign-up;
  - share sheet and text counting on iOS;
  - the inviter row after a real redemption;
  - code entry on the welcome step;
  - layout on small phones.

## Not built

- Deferred deep linking (would need a third-party attribution SDK or a server fingerprinting scheme; both have privacy costs and need approval).
- A notification telling the inviter that a friend joined: it would need a new notification type, and 1.0/1.1 apps may not handle unknown types.
- Contact matching (needs consented, privacy-preserving hashing and a discoverability setting).
