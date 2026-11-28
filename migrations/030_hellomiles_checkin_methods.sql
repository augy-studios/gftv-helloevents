-- 030: HelloMiles, and two more ways to check yourself in (same wifi and
-- location).
--
-- HelloMiles (api/_lib/miles.js) are HelloEvents' own points. They never
-- expire. One HelloMile is worth S$0.01 when it is spent (100 = S$1), and
-- other currencies are converted through SGD at the day's rate
-- (api/_lib/fx.js, the uwuCurrency API). They are earned:
--   - once per account, ever, for each 2FA method: an authenticator app, a
--     passkey, a linked Telegram chat and a confirmed email (the last two
--     only once 2FA is on, as they only then count as a second step), 100
--     each. Removing a method and adding it again does not pay twice;
--   - once per account, ever, for passing an ID check (HelloID, Didit or
--     Veriff): 500;
--   - for every S$1 actually paid for a ticket (not the part paid with
--     HelloMiles), once an organiser marks it Paid; taken back if Paid is
--     unticked or the RSVP goes;
--   - for being checked in at a free event: as many as the organisers set in
--     the event's HelloMiles tab (0 to 1000, 100 unless they change it);
--     taken back if the check-in is undone.
-- They are spent at checkout, on a ticket paid by link or QR code, when the
-- organisers let the event take them, up to their cap in SGD per ticket. They
-- come back if the RSVP goes, or the ticket is switched to paying on the day,
-- before it is confirmed paid.
--
-- 1. gftvevents_miles: the ledger, one row per thing that earned or spent
--    HelloMiles, by source:
--      factor:totp | factor:passkey | factor:telegram | factor:email
--      id_check
--      spend:<event id>     (basis: the amount and currency it was worked out on)
--      checkin:<event id>
--      redeem:<event id>    (negative)
--    The primary key (account, source) is what makes "once" hold. A balance
--    is the sum. gftvevents_miles_redeem spends under a lock on the account,
--    so two checkouts at once cannot spend the same HelloMiles twice.
--    The rows for 2FA methods and ID checks people already had are added
--    below; tickets already paid are added by miles.js the next time the
--    person's account or a checkout page opens, as converting them to SGD
--    needs the day's rates.
--
-- 2. gftvevents_fx_rates: the last exchange rates fetched, per base
--    currency, so a checkout still works when the rates service is down.
--
-- 3. Events: miles_offset_on (HelloMiles can be spent on tickets),
--    miles_offset_max (at most this many SGD off each ticket),
--    miles_checkin (HelloMiles for being checked in at a free event).
--    Self check-in's ways (self_checkin_methods): 'qr' (the changing QR code
--    from 027), 'wifi' (the organiser's check-in page and the attendee's phone
--    connect directly over WebRTC, which only works on the same network) and
--    'location' (within checkin_radius metres of the spot the organiser set
--    with their phone, checkin_lat and checkin_lng; only the distance is
--    worked out, the attendee's position is never kept).
--
-- 4. Attendees: payment_miles (HelloMiles spent on the ticket) and
--    payment_miles_offset (what they took off, in the ticket's currency).
--    checked_in_how gains 'wifi' and 'location'.
--
-- RLS on, no policies, service role only, as everywhere else.

begin;

-- 1. The ledger -----------------------------------------------------------------

create table if not exists gftvevents_miles (
  account_id  uuid not null references gftvevents_accounts (id) on delete cascade,
  source      text not null,
  amount      integer not null check (amount <> 0),
  event_id    uuid references gftvevents_events (id) on delete set null,
  basis       text,
  created_at  timestamptz not null default now(),
  primary key (account_id, source),
  constraint gftvevents_miles_source check (
    source in ('factor:totp', 'factor:passkey', 'factor:telegram', 'factor:email', 'id_check')
    or source ~ '^(spend|checkin|redeem):[0-9a-f-]{36}$'
  )
);
create index if not exists gftvevents_miles_event on gftvevents_miles (event_id) where event_id is not null;
alter table gftvevents_miles enable row level security;

-- Spends p_miles on p_event_id's ticket, once: 'ok', 'already' (spent on it
-- before; nothing changes) or 'not_enough'.
create or replace function gftvevents_miles_redeem(p_account_id uuid, p_event_id uuid, p_miles integer)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance integer;
begin
  if p_miles is null or p_miles <= 0 then
    return 'not_enough';
  end if;
  perform 1 from gftvevents_accounts where id = p_account_id for update;
  if not found then
    return 'not_enough';
  end if;
  if exists (select 1 from gftvevents_miles where account_id = p_account_id and source = 'redeem:' || p_event_id::text) then
    return 'already';
  end if;
  select coalesce(sum(amount), 0) into v_balance from gftvevents_miles where account_id = p_account_id;
  if v_balance < p_miles then
    return 'not_enough';
  end if;
  insert into gftvevents_miles (account_id, source, amount, event_id)
  values (p_account_id, 'redeem:' || p_event_id::text, -p_miles, p_event_id);
  return 'ok';
end;
$$;
revoke all on function gftvevents_miles_redeem(uuid, uuid, integer) from public, anon, authenticated;

-- 2. Exchange rates ----------------------------------------------------------------

create table if not exists gftvevents_fx_rates (
  base        text primary key,
  rates       jsonb not null,
  fetched_at  timestamptz not null default now()
);
alter table gftvevents_fx_rates enable row level security;

-- 3. Events ----------------------------------------------------------------------------

alter table gftvevents_events add column if not exists miles_offset_on boolean not null default false;
alter table gftvevents_events add column if not exists miles_offset_max numeric(12, 2) not null default 10;
alter table gftvevents_events add column if not exists miles_checkin integer not null default 100;
alter table gftvevents_events add column if not exists self_checkin_methods text[] not null default '{qr}';
alter table gftvevents_events add column if not exists checkin_lat double precision;
alter table gftvevents_events add column if not exists checkin_lng double precision;
alter table gftvevents_events add column if not exists checkin_radius integer not null default 100;

alter table gftvevents_events drop constraint if exists gftvevents_events_miles;
alter table gftvevents_events add constraint gftvevents_events_miles check (
  miles_offset_max between 0 and 100000
  and miles_checkin between 0 and 1000
);
alter table gftvevents_events drop constraint if exists gftvevents_events_self_checkin;
alter table gftvevents_events add constraint gftvevents_events_self_checkin check (
  self_checkin_methods <@ array['qr', 'wifi', 'location']::text[]
  and checkin_radius between 25 and 1000
  and (checkin_lat is null or checkin_lat between -90 and 90)
  and (checkin_lng is null or checkin_lng between -180 and 180)
);

-- 4. Attendees -------------------------------------------------------------------------

alter table gftvevents_attendees add column if not exists payment_miles integer;
alter table gftvevents_attendees add column if not exists payment_miles_offset numeric(12, 2);
alter table gftvevents_attendees drop constraint if exists gftvevents_attendees_payment_miles;
alter table gftvevents_attendees add constraint gftvevents_attendees_payment_miles check (
  (payment_miles is null or payment_miles > 0)
  and (payment_miles_offset is null or payment_miles_offset >= 0)
);

alter table gftvevents_attendees drop constraint if exists gftvevents_attendees_checked_in_how;
alter table gftvevents_attendees add constraint gftvevents_attendees_checked_in_how
  check (checked_in_how is null or checked_in_how in ('scan', 'manual', 'self', 'wifi', 'location'));

-- 5. HelloMiles for what people already have --------------------------------------------
-- An authenticator: this site's own, or (staff) the one on gftv.asia.

insert into gftvevents_miles (account_id, source, amount)
select account.id, 'factor:totp', 100
from gftvevents_accounts account
where exists (select 1 from gftvevents_totp_secrets secret where secret.user_id = account.id)
   or exists (select 1 from gftvhello_users staff where staff.id = account.staff_user_id and staff.totp_secret is not null)
on conflict do nothing;

insert into gftvevents_miles (account_id, source, amount)
select distinct passkey.user_id, 'factor:passkey', 100
from gftvevents_passkeys passkey
on conflict do nothing;

-- Telegram and email count once 2FA is on: for staff always (they cannot
-- sign in without it), for a public account once it has an authenticator or
-- a passkey.
insert into gftvevents_miles (account_id, source, amount)
select link.user_id, 'factor:telegram', 100
from gftvevents_telegram_links link
join gftvevents_accounts account on account.id = link.user_id
where account.kind = 'staff'
   or exists (select 1 from gftvevents_miles earned where earned.account_id = account.id and earned.source in ('factor:totp', 'factor:passkey'))
on conflict do nothing;

insert into gftvevents_miles (account_id, source, amount)
select email.user_id, 'factor:email', 100
from gftvevents_email_factors email
join gftvevents_accounts account on account.id = email.user_id
where account.kind = 'staff'
   or exists (select 1 from gftvevents_miles earned where earned.account_id = account.id and earned.source in ('factor:totp', 'factor:passkey'))
on conflict do nothing;

insert into gftvevents_miles (account_id, source, amount)
select account.id, 'id_check', 500
from gftvevents_accounts account
where cardinality(account.id_verified_providers) > 0
on conflict do nothing;

commit;

-- Rollback:
-- begin;
-- alter table gftvevents_attendees drop constraint if exists gftvevents_attendees_checked_in_how;
-- update gftvevents_attendees set checked_in_how = 'self' where checked_in_how in ('wifi', 'location');
-- alter table gftvevents_attendees add constraint gftvevents_attendees_checked_in_how
--   check (checked_in_how is null or checked_in_how in ('scan', 'manual', 'self'));
-- alter table gftvevents_attendees drop constraint if exists gftvevents_attendees_payment_miles;
-- alter table gftvevents_attendees drop column if exists payment_miles_offset, drop column if exists payment_miles;
-- alter table gftvevents_events drop constraint if exists gftvevents_events_self_checkin;
-- alter table gftvevents_events drop constraint if exists gftvevents_events_miles;
-- alter table gftvevents_events drop column if exists checkin_radius, drop column if exists checkin_lng,
--   drop column if exists checkin_lat, drop column if exists self_checkin_methods, drop column if exists miles_checkin,
--   drop column if exists miles_offset_max, drop column if exists miles_offset_on;
-- drop table if exists gftvevents_fx_rates;
-- drop function if exists gftvevents_miles_redeem(uuid, uuid, integer);
-- drop table if exists gftvevents_miles;
-- commit;
