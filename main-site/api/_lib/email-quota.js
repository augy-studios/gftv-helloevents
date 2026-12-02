// Resend's sending quota (migrations/032, docs/email-verification.md): stop
// offering email before the account runs out, instead of failing after.
//
// Resend has no endpoint that says how much is left. Each send's answer
// carries x-resend-daily-quota (emails used today, free plan only) and
// x-resend-monthly-quota (used this month), and once the account is over it
// answers 429 with daily_quota_exceeded or monthly_quota_exceeded. The
// daily quota is a UTC calendar day. The quota belongs to the whole Resend
// account, so other GFTV projects sending through it use it too: what is
// stored here is what HelloEvents' own last send was told.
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
// The quota state is one row, read before each send and written after it.
// When it cannot be read, email is offered as before: the 429 still stops it.

import { database, TABLES } from './supabase.js';
import { optionalEnv } from './env.js';
import { errorDetail } from './http.js';

const ROW_ID = 'resend';
const DAY_MS = 24 * 60 * 60 * 1000;
const WHOLE_NUMBER = /^\d{1,9}$/;

export const EMAIL_KINDS = Object.freeze({ ordinary: 'ordinary', reserved: 'reserved' });

// Thrown by sendEmail when the quota is reached, before sending or from
// Resend's 429. until: when email is expected back, as an ISO time.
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
  const { data, error } = await database().from(TABLES.emailQuota).select('*').eq('id', ROW_ID).maybeSingle();
  if (error) {
    throw error;
  }
  return data;
}

// The emails used today by the row's figures: none when the row is from an
// earlier UTC day.
function usedToday(row, now) {
  if (!row || row.day !== utcDay(now) || !Number.isInteger(row.daily_used)) {
    return 0;
  }
  return row.daily_used;
}

// { resting, until } for one kind of email, from a row as stored.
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

// Whether this kind of email is resting now. Pages use it to grey out the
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

// After an answer from Resend: keeps the quota headers, and blocks email
// after a quota 429. errorName: the "name" in Resend's error body, or null.
// Returns the time email is blocked until when this answer blocked it.
export async function recordSend({ ok, headers, errorName }, now = Date.now()) {
  let row;
  try {
    row = await readRow();
  } catch (cause) {
    console.warn('[helloevents] email quota not read:', errorDetail(cause));
    row = null;
  }
  const today = utcDay(now);
  const next = {
    id: ROW_ID,
    day: today,
    daily_used: usedToday(row, now),
    monthly_used: null,
    blocked_until: null,
    monthly_blocked: false,
    updated_at: new Date(now).toISOString(),
  };
  if (row) {
    next.monthly_used = row.monthly_used;
    next.blocked_until = row.blocked_until;
    next.monthly_blocked = row.monthly_blocked === true;
  }
  const daily = headerCount(headers, 'x-resend-daily-quota');
  if (daily !== null) {
    next.daily_used = daily;
  }
  const monthly = headerCount(headers, 'x-resend-monthly-quota');
  if (monthly !== null) {
    next.monthly_used = monthly;
  }
  let blockedUntil = null;
  if (errorName === 'daily_quota_exceeded') {
    blockedUntil = nextUtcMidnight(now);
    next.daily_used = Math.max(next.daily_used, dailyLimit());
  } else if (errorName === 'monthly_quota_exceeded') {
    blockedUntil = new Date(now + DAY_MS).toISOString();
    next.monthly_blocked = true;
  } else if (ok) {
    next.monthly_blocked = false;
  }
  if (blockedUntil !== null) {
    next.blocked_until = blockedUntil;
  }
  try {
    const { error } = await database().from(TABLES.emailQuota).upsert(next, { onConflict: 'id' });
    if (error) {
      throw error;
    }
  } catch (cause) {
    console.warn('[helloevents] email quota not saved:', errorDetail(cause));
  }
  return blockedUntil;
}
