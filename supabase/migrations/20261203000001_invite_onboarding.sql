-- Phase C: friend-invitation onboarding.
-- Additive only: a private events table, two read RPCs, one logging RPC and
-- one config row. Nothing existing changes, so 1.0/1.1 apps are unaffected.

-- On/off switch for the welcome invite step (and the Home invite card), so it
-- can be turned off without an app release. Any value other than true = off.
insert into public.app_config (key, value) values ('invites.onboarding_enabled', 'true')
on conflict (key) do nothing;

create function public.invite_onboarding_enabled()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select value = 'true'::jsonb from public.app_config where key = 'invites.onboarding_enabled'),
    false
  );
$$;

revoke all on function public.invite_onboarding_enabled() from public, anon;
grant execute on function public.invite_onboarding_enabled() to authenticated;

-- Growth events that only the phone can observe. Everything the database
-- already knows (attributed sign-ups = referrals, first follow, first like or
-- comment) is counted from those tables instead, so it can't be inflated.
-- Private: no client can read it; only the owner, via SQL.
create table public.growth_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  event text not null,
  method text,
  created_at timestamptz not null default now(),
  constraint growth_events_event check (event in (
    'invite_screen_viewed',  -- the welcome invite step or the Invite screen was shown
    'invite_initiated',      -- tapped a way to invite (share sheet, text, contacts)
    'invite_confirmed',      -- iOS reported the share or text as sent (never on open alone)
    'referral_link_opened'   -- an invite link opened the app (logged once signed in)
  )),
  constraint growth_events_method check (method is null or method in ('share', 'sms', 'contacts')),
  constraint growth_events_source check (event <> 'referral_link_opened' or method is null)
);

create index growth_events_event_time_idx on public.growth_events (event, created_at);
create index growth_events_user_time_idx on public.growth_events (user_id, created_at);

alter table public.growth_events enable row level security;
revoke all on public.growth_events from anon, authenticated;

-- Records one event for the caller. Bad names are rejected; past 60 events in
-- an hour, further ones are dropped quietly (a loop can't flood the table).
create function public.log_growth_event(p_event text, p_method text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = v_me) then
    return;
  end if;
  if (select count(*) from public.growth_events
      where user_id = v_me and created_at > now() - interval '1 hour') >= 60 then
    return;
  end if;
  insert into public.growth_events (user_id, event, method) values (v_me, p_event, p_method);
end;
$$;

revoke all on function public.log_growth_event(text, text) from public, anon;
grant execute on function public.log_growth_event(text, text) to authenticated;

-- The person whose invite code the caller redeemed, so the new member can
-- follow them. Only the referred person learns this (it was their code).
-- Null when there is none, either has blocked the other, or the inviter is
-- suspended or banned.
create function public.my_inviter()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select r.referrer_id
  from public.referrals r
  join public.profiles pr on pr.id = r.referrer_id
  join auth.users u on u.id = r.referrer_id
  where r.referred_id = auth.uid()
    and pr.suspended_at is null
    and (u.banned_until is null or u.banned_until < now())
    and not public.is_blocked_between(r.referrer_id, r.referred_id);
$$;

revoke all on function public.my_inviter() from public, anon;
grant execute on function public.my_inviter() to authenticated;
