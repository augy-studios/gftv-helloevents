// Resend's sending quota (migrations/032 and 033, api/_lib/email-quota.js,
// docs/email-verification.md): the quota state on its own, then end to end
// through the routes against the in-memory database, with a recorder in
// place of Resend that can answer with quota headers and 429s.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { browser } from './harness.js';
import { createFakeDb } from './fake-db.js';

process.env.TOTP_ENCRYPTION_KEY = 'a'.repeat(64);
process.env.RESEND_API_KEY = 're_test_key';
process.env.EMAIL_FROM = 'GFTV HelloEvents <events@noreply.globalfurry.tv>';

const { useTestClient } = await import('../api/_lib/supabase.js');
const { emailQuotaState, recordSend } = await import('../api/_lib/email-quota.js');
const { totpAt } = await import('../api/_lib/totp.js');
const route = async (path) => (await import(`../api/${path}.js`)).default;
const signup = await route('auth/signup');
const login = await route('auth/login');
const verify = await route('auth/verify');
const recover = await route('auth/recover');
const security = await route('me/security');

const PASSWORD = 'correct horse battery';
const NOON = Date.parse('2026-12-02T12:00:00Z');
const MIDNIGHT = '2026-12-03T00:00:00.000Z';
let db;
let emails;
// What the stand-in Resend answers next: status, body and headers.
let answer;

globalThis.fetch = async (url, init = {}) => {
  if (String(url) === 'https://api.resend.com/emails') {
    emails.push(JSON.parse(init.body));
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: answer.headers });
  }
  return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
};

beforeEach(() => {
  db = createFakeDb();
  useTestClient(db);
  emails = [];
  answer = { status: 200, body: { id: 'email-1' }, headers: {} };
  delete process.env.EMAIL_DAILY_LIMIT;
  delete process.env.EMAIL_RESERVE;
});

const quotaRow = () => db.table('gftv_email_quota')[0] ?? null;
const today = () => new Date().toISOString().slice(0, 10);
const nextMidnight = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
};
const codeIn = (email) => email.text.match(/Code: (\d{6})/)[1];
const headers = (daily, monthly = 500) => ({ 'x-resend-daily-quota': String(daily), 'x-resend-monthly-quota': String(monthly) });
const quotaError = (name) => ({ status: 429, body: { statusCode: 429, name, message: 'quota' }, headers: {} });

function setUsed(dailyUsed, day = '2026-12-02', extra = {}) {
  db.table('gftv_email_quota').length = 0;
  db.table('gftv_email_quota').push({ id: 'resend', day, daily_used: dailyUsed, monthly_used: null, blocked_until: null, monthly_blocked: false, updated_at: new Date().toISOString(), ...extra });
}

// A signed-up member, signed in, with a confirmed email.
async function memberWithEmail(username = 'otter') {
  const b = browser();
  const r = await b.call(signup, { method: 'POST', body: { username, displayName: 'Otter Pup', email: `${username}@example.com`, password: PASSWORD, country: 'SG', agree: true } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const started = await b.call(security, { method: 'POST', body: { action: 'email-start', password: PASSWORD } });
  assert.equal(started.status, 200, JSON.stringify(started.json));
  const confirmed = await b.call(security, { method: 'POST', body: { action: 'email-confirm', setup: started.json.setup, code: codeIn(emails.at(-1)) } });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.json));
  return b;
}

async function startReset(username = 'otter') {
  const b = browser();
  const started = await b.call(recover, { method: 'POST', body: { action: 'start', identifier: username } });
  assert.equal(started.json.found, true, JSON.stringify(started.json));
  return { b, started: started.json };
}

test('ordinary email stops at 90 of 100 a day, reserved email at 100', async () => {
  setUsed(89);
  assert.deepEqual(await emailQuotaState('ordinary', NOON), { resting: false, until: null });
  setUsed(90);
  assert.deepEqual(await emailQuotaState('ordinary', NOON), { resting: true, until: MIDNIGHT });
  assert.deepEqual(await emailQuotaState('reserved', NOON), { resting: false, until: null });
  setUsed(99);
  assert.deepEqual(await emailQuotaState('reserved', NOON), { resting: false, until: null });
  setUsed(100);
  assert.deepEqual(await emailQuotaState('reserved', NOON), { resting: true, until: MIDNIGHT });
});

test('a new UTC day counts from 0, with no row at all nothing rests', async () => {
  assert.deepEqual(await emailQuotaState('ordinary', NOON), { resting: false, until: null });
  setUsed(100, '2026-12-01');
  assert.deepEqual(await emailQuotaState('ordinary', NOON), { resting: false, until: null });
  assert.deepEqual(await emailQuotaState('reserved', NOON), { resting: false, until: null });
});

test('EMAIL_DAILY_LIMIT and EMAIL_RESERVE move the cut-offs', async () => {
  process.env.EMAIL_DAILY_LIMIT = '50';
  process.env.EMAIL_RESERVE = '5';
  setUsed(45);
  assert.equal((await emailQuotaState('ordinary', NOON)).resting, true);
  assert.equal((await emailQuotaState('reserved', NOON)).resting, false);
  process.env.EMAIL_DAILY_LIMIT = 'lots';
  assert.equal((await emailQuotaState('ordinary', NOON)).resting, false);
});

test('each answer keeps whole-number quota headers, and ignores missing or odd ones', async () => {
  await recordSend({ ok: true, headers: new Headers(headers(37, 812)), errorName: null }, NOON);
  assert.equal(quotaRow().day, '2026-12-02');
  assert.equal(quotaRow().daily_used, 37);
  assert.equal(quotaRow().monthly_used, 812);
  await recordSend({ ok: true, headers: new Headers({}), errorName: null }, NOON);
  assert.equal(quotaRow().daily_used, 37);
  await recordSend({ ok: true, headers: new Headers({ 'x-resend-daily-quota': '0.38' }), errorName: null }, NOON);
  assert.equal(quotaRow().daily_used, 37);
  // The next UTC day starts from 0 when the answer carries no header.
  await recordSend({ ok: true, headers: new Headers({}), errorName: null }, NOON + 24 * 3600 * 1000);
  assert.equal(quotaRow().day, '2026-12-03');
  assert.equal(quotaRow().daily_used, 0);
  assert.equal(quotaRow().monthly_used, 812);
});

test('the row is shared: a lower figure seen by this site never lowers what another project wrote', async () => {
  setUsed(60, '2026-12-02', { updated_by: 'tickets.globalfurry.tv' });
  await recordSend({ ok: true, headers: new Headers(headers(55, 900)), errorName: null }, NOON);
  assert.equal(quotaRow().daily_used, 60);
  assert.equal(quotaRow().monthly_used, 900);
  assert.equal(quotaRow().updated_by, 'events.globalfurry.tv');
  await recordSend({ ok: true, headers: new Headers(headers(61, 901)), errorName: null }, NOON);
  assert.equal(quotaRow().daily_used, 61);
});

test('daily_quota_exceeded rests every email until 00:00 UTC; rate_limit_exceeded rests nothing', async () => {
  assert.equal(await recordSend({ ok: false, headers: new Headers({}), errorName: 'rate_limit_exceeded' }, NOON), null);
  assert.equal((await emailQuotaState('ordinary', NOON)).resting, false);

  assert.equal(await recordSend({ ok: false, headers: new Headers({}), errorName: 'daily_quota_exceeded' }, NOON), MIDNIGHT);
  assert.deepEqual(await emailQuotaState('ordinary', NOON), { resting: true, until: MIDNIGHT });
  assert.deepEqual(await emailQuotaState('reserved', NOON), { resting: true, until: MIDNIGHT });
  assert.equal((await emailQuotaState('reserved', Date.parse(MIDNIGHT))).resting, false);
});

test('monthly_quota_exceeded rests email for 24 hours, then lets one through to see if the month has reset', async () => {
  const until = '2026-12-03T12:00:00.000Z';
  assert.equal(await recordSend({ ok: false, headers: new Headers({}), errorName: 'monthly_quota_exceeded' }, NOON), until);
  assert.equal(quotaRow().monthly_blocked, true);
  assert.deepEqual(await emailQuotaState('ordinary', NOON + 3600 * 1000), { resting: true, until });
  const later = Date.parse(until) + 1000;
  assert.equal((await emailQuotaState('ordinary', later)).resting, false);
  // Still over: another 24 hours.
  assert.equal(await recordSend({ ok: false, headers: new Headers({}), errorName: 'monthly_quota_exceeded' }, later), new Date(later + 24 * 3600 * 1000).toISOString());
  // A send that goes through clears it.
  await recordSend({ ok: true, headers: new Headers({}), errorName: null }, later + 25 * 3600 * 1000);
  assert.equal(quotaRow().monthly_blocked, false);
});

test('at 90 used, Confirm my email rests and is refused without reaching Resend', async () => {
  answer.headers = headers(90);
  const b = await memberWithEmail();
  assert.equal(quotaRow().daily_used, 90);

  const shown = await b.call(security);
  assert.deepEqual(shown.json.emailCodes, { available: true, confirmed: true, address: 'o***r@example.com', resting: true, until: nextMidnight() });

  await b.call(security, { method: 'POST', body: { action: 'email-remove', password: PASSWORD } });
  const sentBefore = emails.length;
  const refused = await b.call(security, { method: 'POST', body: { action: 'email-start', password: PASSWORD } });
  assert.equal(refused.status, 503);
  assert.deepEqual(refused.json, { ok: false, error: 'email_quota_reached', until: nextMidnight() });
  assert.equal(emails.length, sentBefore);
});

test('the reset page is told its email is not resting at 90, and is at 100', async () => {
  await memberWithEmail();
  setUsed(90, today());
  const { b, started } = await startReset();
  assert.deepEqual(started.emailQuota, { resting: false, until: null });
  const sent = await b.call(recover, { method: 'POST', body: { action: 'send', channel: 'email', challenge: started.challenge } });
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  assert.match(emails.at(-1).subject, /\d{6}$/);

  setUsed(100, today());
  const again = await startReset();
  assert.deepEqual(again.started.emailQuota, { resting: true, until: nextMidnight() });
  const refused = await again.b.call(recover, { method: 'POST', body: { action: 'send', channel: 'email', challenge: again.started.challenge } });
  assert.equal(refused.json.error, 'email_quota_reached');
});

test('a 429 from Resend answers email_quota_reached, and the next sign-in shows email resting', async () => {
  const b = await memberWithEmail();
  const started = await b.call(security, { method: 'POST', body: { action: 'totp-start', password: PASSWORD } });
  await b.call(security, { method: 'POST', body: { action: 'totp-finish', setup: started.json.setup, code: totpAt(started.json.secret) } });

  const signIn = browser();
  const first = await signIn.call(login, { method: 'POST', body: { identifier: 'otter', password: PASSWORD } });
  assert.equal(first.json.step, 'verify');
  assert.deepEqual(first.json.emailQuota, { resting: false, until: null });

  answer = quotaError('daily_quota_exceeded');
  const refused = await signIn.call(verify, { method: 'POST', body: { challenge: first.json.challenge, method: 'email-send' } });
  assert.equal(refused.status, 503);
  assert.deepEqual(refused.json, { ok: false, error: 'email_quota_reached', until: nextMidnight() });

  const again = await browser().call(login, { method: 'POST', body: { identifier: 'otter', password: PASSWORD } });
  assert.deepEqual(again.json.emailQuota, { resting: true, until: nextMidnight() });
});

test('a rate-limit 429 is still email_send_failed, and rests nothing', async () => {
  const b = await memberWithEmail();
  await b.call(security, { method: 'POST', body: { action: 'email-remove', password: PASSWORD } });
  answer = quotaError('rate_limit_exceeded');
  const failed = await b.call(security, { method: 'POST', body: { action: 'email-start', password: PASSWORD } });
  assert.equal(failed.status, 502);
  assert.equal(failed.json.error, 'email_send_failed');
  assert.equal((await b.call(security)).json.emailCodes.resting, false);
});
