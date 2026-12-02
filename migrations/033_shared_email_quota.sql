-- 033: Resend's quota, shared with every GFTV project (api/_lib/email-quota.js,
-- docs/email-verification.md section 1.5).
--
-- The quota belongs to the whole Resend account, which every GFTV project
-- sends through. Until now HelloEvents kept what its own sends were told in
-- gftvevents_email_quota (migrations/032), so it only learnt of other
-- projects' sends from the headers on its own next send. Now every project
-- on this Supabase project reads and writes one row, gftv_email_quota (id
-- 'resend'), through gftv_email_quota_record, which merges in the database:
-- on the same UTC day the higher daily figure wins, so two projects writing
-- at once never lower each other's figures.
--
-- The table and function are the ones in docs/email-verification.md
-- (section 5.1, part 4), identical in every project: if another GFTV
-- project created them first, this finds them there.
--
--   day              the UTC date daily_used belongs to; on any other day
--                    it counts as 0, so nothing has to run at midnight
--   daily_used       the highest x-resend-daily-quota seen that day
--   monthly_used     the last x-resend-monthly-quota seen
--   blocked_until    after a quota 429: no email of any kind until then
--   monthly_blocked  after monthly_quota_exceeded, until a send succeeds
--   updated_by       the hostname of the site that wrote last
--
-- What gftvevents_email_quota last saw is carried over. That table is no
-- longer read or written; drop it once this deploy is live (below).
--
-- RLS on, no policies, service role only, as everywhere else.

begin;

create table if not exists gftv_email_quota (
  id               text primary key check (id = 'resend'),
  day              date not null,
  daily_used       integer not null default 0 check (daily_used >= 0),
  monthly_used     integer check (monthly_used is null or monthly_used >= 0),
  blocked_until    timestamptz,
  monthly_blocked  boolean not null default false,
  updated_by       text,
  updated_at       timestamptz not null default now()
);
alter table gftv_email_quota enable row level security;

-- After each send: merges what Resend said into the shared row. On the same
-- day the higher daily figure wins; a new day starts from what this send
-- saw; a late write about an earlier day changes nothing about the day.
-- Null parameters leave their column as it is.
create or replace function gftv_email_quota_record(
  p_day date,
  p_daily_used integer,
  p_monthly_used integer,
  p_blocked_until timestamptz,
  p_monthly_blocked boolean,
  p_sender text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into gftv_email_quota as q (id, day, daily_used, monthly_used, blocked_until, monthly_blocked, updated_by, updated_at)
  values ('resend', p_day, coalesce(p_daily_used, 0), p_monthly_used, p_blocked_until, coalesce(p_monthly_blocked, false), p_sender, now())
  on conflict (id) do update
    set daily_used = case
                       when q.day = p_day then greatest(q.daily_used, coalesce(p_daily_used, q.daily_used))
                       when q.day < p_day then coalesce(p_daily_used, 0)
                       else q.daily_used
                     end,
        day = greatest(q.day, p_day),
        monthly_used = coalesce(p_monthly_used, q.monthly_used),
        blocked_until = case
                          when p_blocked_until is null then q.blocked_until
                          else greatest(coalesce(q.blocked_until, p_blocked_until), p_blocked_until)
                        end,
        monthly_blocked = coalesce(p_monthly_blocked, q.monthly_blocked),
        updated_by = p_sender,
        updated_at = now();
end;
$$;
revoke all on function gftv_email_quota_record(date, integer, integer, timestamptz, boolean, text) from public, anon, authenticated;
grant execute on function gftv_email_quota_record(date, integer, integer, timestamptz, boolean, text) to service_role;

-- Carry over what HelloEvents' own row last saw. Merged like any send, so it
-- never lowers what another project already wrote, and a "false" never
-- clears another project's monthly block.
select gftv_email_quota_record(day, daily_used, monthly_used, blocked_until, nullif(monthly_blocked, false), 'events.globalfurry.tv')
from gftvevents_email_quota
where id = 'resend';

commit;

-- Once this deploy is live, the old table can go:
-- drop table if exists gftvevents_email_quota;

-- Rollback (HelloEvents' part only: leave gftv_email_quota and its function
-- while any other project uses them, and deploy the previous
-- api/_lib/email-quota.js first):
-- nothing to undo here; gftvevents_email_quota is still in place until the
-- drop above is run.
