-- 031: HelloMiles rates per event, set by admins (api/_lib/miles-rules.js).
--
-- 1. Events: miles_earn_rate, the HelloMiles a paid ticket earns for every
--    S$1 actually paid, rounded down (0 to 10, in steps of 0.5; 5 unless an
--    admin changes it, for every event including those already made; 0
--    earns nothing), and miles_redeem_rate, the HelloMiles that make S$1
--    off a ticket at checkout (1 to 100, 100 unless an admin changes it;
--    fewer makes each one worth more). Event editors see them but only
--    admins change them.
--
-- 2. Attendees: payment_miles_earn_rate, the event's earn rate when the
--    ticket was marked Paid. It is kept with the ticket, so changing the
--    event's rate later only changes tickets marked Paid after that; null
--    (tickets paid before this migration) keeps the 1 they earned then.
--    Unticking Paid clears it.
--    What HelloMiles took off a ticket was already kept with it
--    (payment_miles, payment_miles_offset), so a new redemption rate only
--    changes checkouts from then on.

begin;

alter table gftvevents_events add column if not exists miles_earn_rate numeric(3, 1) not null default 5;
alter table gftvevents_events add column if not exists miles_redeem_rate integer not null default 100;
alter table gftvevents_events drop constraint if exists gftvevents_events_miles_rates;
alter table gftvevents_events add constraint gftvevents_events_miles_rates check (
  miles_earn_rate between 0 and 10
  and miles_earn_rate * 2 = floor(miles_earn_rate * 2)
  and miles_redeem_rate between 1 and 100
);

alter table gftvevents_attendees add column if not exists payment_miles_earn_rate numeric(3, 1);
alter table gftvevents_attendees drop constraint if exists gftvevents_attendees_miles_earn_rate;
alter table gftvevents_attendees add constraint gftvevents_attendees_miles_earn_rate check (
  payment_miles_earn_rate is null or payment_miles_earn_rate between 0 and 10
);

commit;

-- Rollback:
-- begin;
-- alter table gftvevents_attendees drop constraint if exists gftvevents_attendees_miles_earn_rate;
-- alter table gftvevents_attendees drop column if exists payment_miles_earn_rate;
-- alter table gftvevents_events drop constraint if exists gftvevents_events_miles_rates;
-- alter table gftvevents_events drop column if exists miles_redeem_rate, drop column if exists miles_earn_rate;
-- commit;
