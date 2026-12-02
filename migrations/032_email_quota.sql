-- 032: Resend's sending quota, so the site stops offering email before the
-- account runs out instead of failing after (api/_lib/email-quota.js,
-- docs/email-verification.md).
--
-- gftvevents_email_quota: one row (id 'resend'), what HelloEvents' last send
-- was told. Resend has no endpoint for the quota; each send's answer carries
-- x-resend-daily-quota (free plan only) and x-resend-monthly-quota, and an
-- account over its quota answers 429 daily_quota_exceeded or
-- monthly_quota_exceeded. The quota belongs to the whole Resend account, so
-- other GFTV projects sending through it are only seen at HelloEvents' next
-- send.
--
--   day              the UTC date daily_used belongs to; on any other day
--                    it counts as 0, so nothing has to run at midnight
--   daily_used       the last x-resend-daily-quota seen that day
--   monthly_used     the last x-resend-monthly-quota seen
--   blocked_until    after a quota 429: no email of any kind until then
--                    (the next 00:00 UTC for the daily quota, 24 hours on
--                    for the monthly one)
--   monthly_blocked  after monthly_quota_exceeded, until a send succeeds
--
-- Ordinary email (confirming an address, sign-in codes) stops at
-- EMAIL_DAILY_LIMIT - EMAIL_RESERVE (90 of 100); reset codes and the reset
-- notice keep the rest.
--
-- RLS on, no policies, service role only, as everywhere else.

begin;

create table if not exists gftvevents_email_quota (
  id               text primary key check (id = 'resend'),
  day              date not null,
  daily_used       integer not null default 0 check (daily_used >= 0),
  monthly_used     integer check (monthly_used is null or monthly_used >= 0),
  blocked_until    timestamptz,
  monthly_blocked  boolean not null default false,
  updated_at       timestamptz not null default now()
);
alter table gftvevents_email_quota enable row level security;

commit;

-- Rollback:
-- begin;
-- drop table if exists gftvevents_email_quota;
-- commit;
