// Resend's sending quota (migrations/032 and 033, docs/email-verification.md
// section 1.5): stop offering email before the account runs out, instead of
// failing after.
//
// Resend has no endpoint that says how much is left. Each send's answer
// carries x-resend-daily-quota (emails used today, free plan only) and
// x-resend-monthly-quota (used this month), and once the account is over
// it answers 429 with daily_quota_exceeded or monthly_quota_exceeded. The
// daily quota is a UTC calendar day.
//
// The quota belongs to the whole Resend account, which every GFTV project
// shares, so every project keeps it in one shared row (gftv_email_quota,
// id "resend", migrations/033), merged in the database by
// gftv_email_quota_record: on the same UTC day the higher daily figure wins,
// so a late write from one project never lowers what another has just seen.
// This file is section 6.8 of docs/email-verification.md, with its imports
// pointed at HelloEvents' own modules.
//
// Two kinds of email:
//   ordinary  confirming an address, a sign-in code. Stops at
//             EMAIL_DAILY_LIMIT - EMAIL_RESERVE (90 of 100).
//   reserved  a password-reset code, the "your password was reset" note.
//             Stops at EMAIL_DAILY_LIMIT (100), or after a quota 429.
//
// After daily_quota_exceeded, nothing is sent until the next 00:00 UTC.
// After monthly_quota_exceeded, nothing for 24 hours; then one email is let
// through to see whether the month has reset (the billing date is not known
// here), and each further 429 waits another 24 hours.
//
// When the row cannot be read or saved, email is offered as before: the
// 429 still stops it.

import { database, TABLES } from './supabase.js';
import { optionalEnv, siteHost } from './env.js';
import { errorDetail } from './http.js';

const RECORD_FUNCTION = 'gftv_email_quota_record';

const ROW_ID = 'resend';
const DAY_MS = 24 * 60 * 60 * 1000;
const WHOLE_NUMBER = /^\d{1,9}$/;

export const EMAIL_KINDS = Object.freeze({ ordinary: 'ordinary', reserved: 'reserved' });

// Thrown by sendEmail when the quota is reached, before sending or from
// Resend's 429.
// until: when email is expected back, as an ISO time.
export class EmailQuotaError extends Error {
  constructor(until) {
    super('email quota reached');
    this.code = 'email_quota_reached';
    this.until = until;
  }
}

function wholeNumberEnv(name, fallback) {
  const text = optionalEnv(name);
  if (!WHOLE_NUMBER.test(text)) {
    return fallback;
  }
  return Number(text);
}

function dailyLimit() {
  return wholeNumberEnv('EMAIL_DAILY_LIMIT', 100);
}

function reserve() {
  return Math.min(wholeNumberEnv('EMAIL_RESERVE', 10), dailyLimit());
}

function utcDay(now) {
  return new Date(now).toISOString().slice(0, 10);
}

function nextUtcMidnight(now) {
  const date = new Date(now);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)).toISOString();
}

async function readRow() {
  const { data, error } = await database()
    .from(TABLES.emailQuota)
    .select('id, day, daily_used, blocked_until')
    .eq('id', ROW_ID)
    .maybeSingle();
  if (error) {
    throw error;
  }
  return data;
}

// Emails used today by the row: none when the row is from an earlier day.
function usedToday(row, now) {
  if (!row || row.day !== utcDay(now) || !Number.isInteger(row.daily_used)) {
    return 0;
  }
  return row.daily_used;
}

function stateOf(row, kind, now) {
  if (row && row.blocked_until && new Date(row.blocked_until).getTime() > now) {
    return { resting: true, until: new Date(row.blocked_until).toISOString() };
  }
  let cutoff = dailyLimit() - reserve();
  if (kind === EMAIL_KINDS.reserved) {
    cutoff = dailyLimit();
  }
  if (usedToday(row, now) >= cutoff) {
    return { resting: true, until: nextUtcMidnight(now) };
  }
  return { resting: false, until: null };
}

// { resting, until } for one kind of email. Pages use it to grey out the
// button; sendEmail uses it to refuse without calling Resend.
export async function emailQuotaState(kind, now = Date.now()) {
  let row;
  try {
    row = await readRow();
  } catch (cause) {
    console.warn('[helloevents] email quota not read:', errorDetail(cause));
    return { resting: false, until: null };
  }
  return stateOf(row, kind, now);
}

// A quota header as a whole number, or null when missing or not one.
function headerCount(headers, name) {
  if (!headers || typeof headers.get !== 'function') {
    return null;
  }
  const value = headers.get(name);
  if (typeof value !== 'string' || !WHOLE_NUMBER.test(value.trim())) {
    return null;
  }
  return Number(value.trim());
}

// After any answer from Resend: keeps the quota headers, and blocks email
// after a quota 429. errorName: the "name" in Resend's error body, or null.
// Returns the time email is blocked until when this answer blocked it.
export async function recordSend({ ok, headers, errorName }, now = Date.now()) {
  let daily = headerCount(headers, 'x-resend-daily-quota');
  const monthly = headerCount(headers, 'x-resend-monthly-quota');
  let blockedUntil = null;
  let monthlyBlocked = null; // null: leave as it is
  if (errorName === 'daily_quota_exceeded') {
    blockedUntil = nextUtcMidnight(now);
    if (daily === null) {
      daily = 0;
    }
    daily = Math.max(daily, dailyLimit());
  } else if (errorName === 'monthly_quota_exceeded') {
    blockedUntil = new Date(now + DAY_MS).toISOString();
    monthlyBlocked = true;
  } else if (ok) {
    monthlyBlocked = false;
  }
  try {
    const { error } = await database().rpc(RECORD_FUNCTION, {
      p_day: utcDay(now),
      p_daily_used: daily,
      p_monthly_used: monthly,
      p_blocked_until: blockedUntil,
      p_monthly_blocked: monthlyBlocked,
      p_sender: siteHost(),
    });
    if (error) {
      throw error;
    }
  } catch (cause) {
    console.warn('[helloevents] email quota not saved:', errorDetail(cause));
  }
  return blockedUntil;
}
