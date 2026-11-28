// Routes end to end against the in-memory database (fake-db.js), with
// Telegram's API replaced by a recorder. Staff accounts: the 2FA rule, sign
// in with a shared GFTV account, data minimisation on the public routes,
// RSVP and capacity, editor roles, the Telegram webhook, and the cross-site
// checks. Public accounts, notifications and covers are in public.test.js.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { createHash } from 'node:crypto';
import { browser, leaks, ORIGIN } from './harness.js';
import { createFakeDb } from './fake-db.js';

process.env.TELEGRAM_BOT_TOKEN = 'test-token';
process.env.TELEGRAM_BOT_USERNAME = 'HelloEventsTestBot';
process.env.TELEGRAM_WEBHOOK_SECRET = 'test_webhook_secret';
process.env.CRON_SECRET = 'cron-test';

const { useTestClient } = await import('../api/_lib/supabase.js');
const { totpAt } = await import('../api/_lib/totp.js');
const login = (await import('../api/auth/login.js')).default;
const verify = (await import('../api/auth/verify.js')).default;
const sessionRoute = (await import('../api/auth/session.js')).default;
const feed = (await import('../api/events/feed.js')).default;
const detail = (await import('../api/events/detail.js')).default;
const rsvp = (await import('../api/events/rsvp.js')).default;
const manage = (await import('../api/manage/events.js')).default;
const security = (await import('../api/me/security.js')).default;
const rsvps = (await import('../api/me/rsvps.js')).default;
const webhook = (await import('../api/telegram/webhook.js')).default;
const cleanup = (await import('../api/cron/cleanup.js')).default;

const SHARED_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const PASSWORD = 'correct horse battery';
let db;
let sent;

// Telegram's Bot API, recorded rather than called.
globalThis.fetch = async (url, init) => {
  sent.push({ url: String(url), body: JSON.parse(init.body) });
  return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
};

async function addUser(over = {}) {
  const row = {
    username: over.username ?? `user${db.table('gftvhello_users').length}`,
    display_name: 'A Furry',
    email: `${over.username ?? db.table('gftvhello_users').length}@example.com`,
    password_hash: await bcrypt.hash(PASSWORD, 4),
    is_approved: true,
    ...over,
  };
  const { data } = await db.from('gftvhello_users').insert(row).select('id').single();
  return data.id;
}

function addEvent(over = {}) {
  const row = {
    id: crypto.randomUUID(),
    slug: over.slug ?? `event-${db.table('gftvevents_events').length + 1}`,
    title: 'Furmeet',
    status: 'published',
    starts_at: new Date(Date.now() + 7 * 86400_000).toISOString(),
    ends_at: null,
    ...over,
  };
  db.from('gftvevents_events').insert(row).then(() => {});
  return row;
}

async function signIn(b, username) {
  const r = await b.call(login, { method: 'POST', body: { identifier: username, password: PASSWORD } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const v = await b.call(verify, { method: 'POST', body: { challenge: r.json.challenge, method: 'totp', code: totpAt(SHARED_SECRET) } });
  assert.equal(v.status, 200, JSON.stringify(v.json));
  return v;
}

beforeEach(() => {
  db = createFakeDb();
  useTestClient(db);
  sent = [];
});

// ---------------------------------------------------------------------------
// The 2FA gate
// ---------------------------------------------------------------------------

test('a staff account with no second factor is refused and told to use gftv.asia, as on OneLink', async () => {
  await addUser({ username: 'newfox' });
  const b = browser();
  const r = await b.call(login, { method: 'POST', body: { identifier: 'newfox', password: PASSWORD } });
  assert.equal(r.status, 403);
  assert.equal(r.json.error, 'staff_needs_2fa');
  assert.equal(r.json.challenge, undefined);
  assert.equal(r.headers['set-cookie'], undefined, 'no cookie after the password alone');
  assert.equal(db.table('gftvevents_sessions').length, 0);
  assert.equal(db.table('gftvevents_auth_challenges').length, 0);
  assert.equal((await b.call(sessionRoute)).json.signedIn, false);
  // Nothing is ever written to the shared account.
  assert.equal(db.table('gftvhello_users')[0].totp_secret, null);
});

test('a staff session is a hashed cookie, and the staff account row is made on first sign-in', async () => {
  const id = await addUser({ username: 'firstfox', totp_secret: SHARED_SECRET });
  const b = browser();
  const v = await signIn(b, 'firstfox');
  assert.match(String(v.headers['set-cookie']), /^__Host-ghe_session=.+; Path=\/; Max-Age=\d+; HttpOnly; Secure; SameSite=Strict/);
  const cookie = b.jar.get('__Host-ghe_session');
  assert.equal(db.table('gftvevents_sessions')[0].token_hash, createHash('sha256').update(cookie).digest('hex'));
  const account = db.table('gftvevents_accounts').find((a) => a.id === id);
  assert.equal(account.kind, 'staff');
  assert.equal(account.staff_user_id, id);
  assert.deepEqual(leaks(v.json), []);
});

test('a staff account with an authenticator on gftv.asia signs in with it here', async () => {
  await addUser({ username: 'staffcat', totp_secret: SHARED_SECRET });
  const b = browser();
  const r = await b.call(login, { method: 'POST', body: { identifier: 'StaffCat', password: PASSWORD } });
  assert.equal(r.json.step, 'verify');
  const bad = await b.call(verify, { method: 'POST', body: { challenge: r.json.challenge, method: 'totp', code: '123456' } });
  assert.equal(bad.json.error, 'code_wrong');
  const good = await b.call(verify, { method: 'POST', body: { challenge: r.json.challenge, method: 'totp', code: totpAt(SHARED_SECRET) } });
  assert.equal(good.status, 200);
  // The answer is only ok (help desk #18); the session says who it is.
  assert.equal((await b.call(sessionRoute)).json.user.username, 'staffcat');
  // A used challenge cannot be replayed.
  const replay = await browser().call(verify, { method: 'POST', body: { challenge: r.json.challenge, method: 'totp', code: totpAt(SHARED_SECRET) } });
  assert.equal(replay.json.error, 'challenge_expired');
});

test('five wrong codes end the challenge', async () => {
  await addUser({ username: 'wolf', totp_secret: SHARED_SECRET });
  const b = browser();
  const r = await b.call(login, { method: 'POST', body: { identifier: 'wolf', password: PASSWORD } });
  for (let i = 0; i < 5; i += 1) await b.call(verify, { method: 'POST', body: { challenge: r.json.challenge, method: 'totp', code: '000000' } });
  const late = await b.call(verify, { method: 'POST', body: { challenge: r.json.challenge, method: 'totp', code: totpAt(SHARED_SECRET) } });
  assert.equal(late.json.error, 'challenge_expired');
});

test('wrong password, unknown account and unapproved account', async () => {
  await addUser({ username: 'pending', is_approved: false, totp_secret: SHARED_SECRET });
  await addUser({ username: 'otter', totp_secret: SHARED_SECRET });
  const b = browser();
  assert.equal((await b.call(login, { method: 'POST', body: { identifier: 'otter', password: 'nope' } })).json.error, 'invalid_credentials');
  assert.equal((await b.call(login, { method: 'POST', body: { identifier: 'nobody', password: PASSWORD } })).json.error, 'invalid_credentials');
  const denied = await b.call(login, { method: 'POST', body: { identifier: 'pending', password: PASSWORD } });
  assert.equal(denied.status, 403);
  assert.equal(denied.json.error, 'no_access');
});

test('a shared backup code in the SHA-256 format works once and is spent', async () => {
  const id = await addUser({ username: 'bun', totp_secret: SHARED_SECRET });
  const code = 'ABCDE-12345';
  await db.from('gftvhello_backup_codes').insert({ user_id: id, code_hash: createHash('sha256').update('ABCDE12345').digest('hex') });
  const b = browser();
  const r = await b.call(login, { method: 'POST', body: { identifier: 'bun', password: PASSWORD } });
  assert.equal(r.json.methods.backup, true);
  const ok = await b.call(verify, { method: 'POST', body: { challenge: r.json.challenge, method: 'backup', code } });
  assert.equal(ok.status, 200);
  assert.equal(db.table('gftvhello_backup_codes').length, 0);
});

test('state-changing requests from another origin, or not JSON, are refused', async () => {
  const b = browser();
  const cross = await b.call(login, { method: 'POST', body: {}, headers: { origin: 'https://evil.example' } });
  assert.equal(cross.status, 403);
  assert.equal(cross.json.error, 'bad_origin');
  const form = await b.call(login, { method: 'POST', body: {}, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  assert.equal(form.status, 415);
});

// ---------------------------------------------------------------------------
// Public routes: only released events, only allowed fields
// ---------------------------------------------------------------------------

test('the feed shows released events only, with hidden prices and dates kept back', async () => {
  // A fixed start and a distinctive hidden price, so the "no price leaked"
  // check below cannot match digits that happen to be in a timestamp.
  addEvent({ slug: 'live-one', starts_at: '2099-03-14T10:00:00.000Z', price_type: 'paid', price_min: 98765.43, currency: 'XTS', price_hidden: true, staff_notes: 'secret note' });
  addEvent({ slug: 'a-draft', status: 'draft' });
  addEvent({ slug: 'not-yet', publish_at: new Date(Date.now() + 3600_000).toISOString() });
  addEvent({ slug: 'tba-one', dates_hidden: true, starts_at: '2027-05-01T00:00:00.000Z' });
  addEvent({ slug: 'over-one', starts_at: new Date(Date.now() - 86400_000).toISOString() });

  const b = browser();
  const upcoming = await b.call(feed, { query: { when: 'upcoming' } });
  assert.deepEqual(upcoming.json.events.map((e) => e.slug), ['live-one']);
  assert.deepEqual(upcoming.json.events[0].price, { type: 'tba' });
  assert.equal(JSON.stringify(upcoming.json).includes('secret note'), false);
  assert.equal(JSON.stringify(upcoming.json).includes('98765'), false, 'hidden price amount');
  assert.equal(JSON.stringify(upcoming.json).includes('XTS'), false, 'hidden price currency');
  assert.deepEqual(leaks(upcoming.json), []);
  // Never cached, so an edit or a cancellation shows on the home page at once.
  assert.equal(upcoming.headers['cache-control'], 'no-store');

  const tba = await b.call(feed, { query: { when: 'tba' } });
  assert.deepEqual(tba.json.events.map((e) => e.slug), ['tba-one']);
  assert.equal(JSON.stringify(tba.json).includes('2027-05-01'), false);

  const past = await b.call(feed, { query: { when: 'past' } });
  assert.deepEqual(past.json.events.map((e) => e.slug), ['over-one']);

  // Unreleased events answer exactly like missing ones.
  for (const slug of ['a-draft', 'not-yet', 'no-such-event']) {
    const r = await b.call(detail, { query: { slug } });
    assert.equal(r.status, 404, slug);
    assert.equal(r.json.error, 'not_found');
  }
});

test('the feed searches title, summary, place and organiser, every word, released events only', async () => {
  const later = (days) => new Date(Date.now() + days * 86400_000).toISOString();
  addEvent({ slug: 'bay-walk', title: 'Marina Bay Walk', starts_at: later(3) });
  addEvent({ slug: 'sketch-meet', title: 'Sketch Meet', summary: 'Drawing by the bay.', starts_at: later(4) });
  addEvent({ slug: 'jb-con', title: 'Southern Con', city: 'Johor Bahru', organiser_name: 'Paws Malaysia', starts_at: later(5) });
  addEvent({ slug: 'secret-bay', title: 'Bay Draft', status: 'draft', starts_at: later(6) });
  const b = browser();
  const found = async (q, when = 'upcoming') => (await b.call(feed, { query: { when, q } })).json.events.map((e) => e.slug);

  assert.deepEqual(await found('bay'), ['bay-walk', 'sketch-meet'], 'title or summary, never a draft');
  assert.deepEqual(await found('BAY walk'), ['bay-walk'], 'every word, any case');
  assert.deepEqual(await found('johor'), ['jb-con'], 'the city');
  assert.deepEqual(await found('paws'), ['jb-con'], 'the organiser');
  assert.deepEqual(await found('nothing like this'), []);
  assert.deepEqual(await found('bay', 'past'), [], 'within the When picked');
  // Wildcards and PostgREST syntax are only text.
  assert.deepEqual(await found('%'), ['bay-walk', 'sketch-meet', 'jb-con'], 'a lone wildcard is no search');
  // Syntax typed into a search is just more words to find: no draft slips in.
  assert.deepEqual(await found('bay),status.eq.draft'), []);
  assert.deepEqual(await found('bay)'), ['bay-walk', 'sketch-meet']);
});

test('editors may preview an unreleased event; members may not', async () => {
  addEvent({ slug: 'a-draft', status: 'draft' });
  await addUser({ username: 'editor', totp_secret: SHARED_SECRET, is_editor: true });
  await addUser({ username: 'member', totp_secret: SHARED_SECRET });
  const ed = browser();
  await signIn(ed, 'editor');
  const r = await ed.call(detail, { query: { slug: 'a-draft' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.preview, true);
  const mem = browser();
  await signIn(mem, 'member');
  assert.equal((await mem.call(detail, { query: { slug: 'a-draft' } })).status, 404);
});

// ---------------------------------------------------------------------------
// RSVP
// ---------------------------------------------------------------------------

test('RSVP needs a session, respects capacity, and reveals the online link only to people going', async () => {
  const event = addEvent({ slug: 'small-meet', capacity: 1, is_online: true, online_url: 'https://meet.example.com/abc', address_attendees_only: true, venue_address: '1 Hidden Lane' });
  await addUser({ username: 'first', totp_secret: SHARED_SECRET });
  await addUser({ username: 'second', totp_secret: SHARED_SECRET });

  const anon = browser();
  const refused = await anon.call(rsvp, { method: 'POST', body: { slug: 'small-meet', going: true } });
  assert.equal(refused.status, 401);
  const anonView = await anon.call(detail, { query: { slug: 'small-meet' } });
  assert.equal(JSON.stringify(anonView.json).includes('meet.example.com'), false);
  assert.equal(JSON.stringify(anonView.json).includes('Hidden Lane'), false);

  const a = browser();
  await signIn(a, 'first');
  const going = await a.call(rsvp, { method: 'POST', body: { slug: 'small-meet', going: true } });
  assert.equal(going.status, 200);
  assert.equal(going.json.event.where.onlineUrl, 'https://meet.example.com/abc');
  assert.equal(going.json.event.where.locations[0].address, '1 Hidden Lane');
  assert.equal(going.json.event.going, 1);
  assert.deepEqual(leaks(going.json), []);

  const b = browser();
  await signIn(b, 'second');
  const full = await b.call(rsvp, { method: 'POST', body: { slug: 'small-meet', going: true } });
  assert.equal(full.status, 409);
  assert.equal(full.json.error, 'event_full');

  const mine = await a.call(rsvps);
  assert.deepEqual(mine.json.upcoming.map((r) => r.event.slug), ['small-meet']);

  await a.call(rsvp, { method: 'POST', body: { slug: 'small-meet', going: false } });
  assert.equal(db.table('gftvevents_attendees').filter((r) => r.event_id === event.id).length, 0);
  assert.equal((await b.call(rsvp, { method: 'POST', body: { slug: 'small-meet', going: true } })).status, 200);
});

test('someone can come only for the meals an event offers, change their choice, and editors see it', async () => {
  const event = addEvent({
    slug: 'meal-meet', capacity: 2, description: 'About the meet.', description_zh: '关于聚会。',
    meal_options: [{ id: 'lunch', label: null }, { id: 'dinner', label: null }, { id: 'm-tea123', label: 'High tea' }],
  });
  await addUser({ username: 'diner', totp_secret: SHARED_SECRET });
  await addUser({ username: 'boss', totp_secret: SHARED_SECRET, is_editor: true, is_approved: true });
  const b = browser();
  await signIn(b, 'diner');

  const page = await b.call(detail, { query: { slug: 'meal-meet' } });
  assert.deepEqual(page.json.event.meals.map((meal) => meal.id), ['lunch', 'dinner', 'm-tea123']);
  assert.deepEqual(page.json.event.viewer.meals, []);

  const notOffered = await b.call(rsvp, { method: 'POST', body: { slug: 'meal-meet', going: true, meals: ['breakfast'] } });
  assert.equal(notOffered.status, 400);
  assert.equal(notOffered.json.error, 'meal_not_offered');
  assert.equal(db.table('gftvevents_attendees').length, 0);

  const going = await b.call(rsvp, { method: 'POST', body: { slug: 'meal-meet', going: true, meals: ['m-tea123', 'lunch'] } });
  assert.equal(going.status, 200);
  const { checkinCode, ...viewer } = going.json.event.viewer;
  assert.match(checkinCode, /^ghe1\.[0-9a-f-]{36}\.1\.[A-Za-z0-9_-]{22}$/, 'their check-in QR code (migrations/027)');
  assert.deepEqual(viewer, { signedIn: true, going: true, lepak: false, rsvpNumber: 1, ticketName: null, meals: ['lunch', 'm-tea123'], canManage: false, volunteer: false, fursuiter: false, volunteered: false, volunteerDiscount: false, needsCountry: false, needsIdCheck: false, checkedInAt: null, selfCheckin: null, entry: null, payment: { method: null, status: 'none' }, contact: {}, contactMissing: false, registration: { answers: {}, photos: {}, missing: false, accountMissing: [], personal: {}, tier: null, asked: [], open: false }, canUpgrade: false });
  assert.equal(going.json.event.going, 0, 'a meal-only attendee takes no space');

  const changed = await b.call(rsvp, { method: 'POST', body: { slug: 'meal-meet', going: true, meals: ['dinner'] } });
  assert.deepEqual(changed.json.event.viewer.meals, ['dinner']);
  assert.equal(db.table('gftvevents_attendees').length, 1);
  assert.ok(db.table('gftvevents_audit_logs').some((row) => row.action === 'rsvp.meals_changed'));
  assert.deepEqual((await b.call(detail, { query: { slug: 'meal-meet' } })).json.event.viewer.meals, ['dinner']);

  const whole = await b.call(rsvp, { method: 'POST', body: { slug: 'meal-meet', going: true, meals: [] } });
  assert.deepEqual(whole.json.event.viewer.meals, []);
  await b.call(rsvp, { method: 'POST', body: { slug: 'meal-meet', going: true, meals: ['lunch'] } });

  const editor = browser();
  await signIn(editor, 'boss');
  const managed = await editor.call(manage, { query: { id: event.id } });
  assert.deepEqual(managed.json.event.meals, [
    { id: 'lunch', label: '', limit: '', locations: [] },
    { id: 'dinner', label: '', limit: '', locations: [] },
    { id: 'm-tea123', label: 'High tea', limit: '', locations: [] },
  ]);
  assert.deepEqual(managed.json.attendees.map((a) => [a.username, a.meals]), [['diner', ['lunch']]]);

  // Lunch is no longer offered: the attendee's choice is kept, but not shown.
  const saved = await editor.call(manage, { method: 'POST', body: { action: 'update', id: event.id, event: { ...managed.json.event, meals: [{ id: 'dinner' }] } } });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.deepEqual(saved.json.event.meals, [{ id: 'dinner', label: '', limit: '', locations: [] }]);
  assert.deepEqual((await editor.call(manage, { query: { id: event.id } })).json.attendees[0].meals, []);
  assert.deepEqual((await b.call(detail, { query: { slug: 'meal-meet' } })).json.event.viewer.meals, []);
  // A save from a page that knows nothing about meals leaves them as they are.
  const { meals: _meals, ...withoutMeals } = saved.json.event;
  const untouched = await editor.call(manage, { method: 'POST', body: { action: 'update', id: event.id, event: withoutMeals } });
  assert.deepEqual(untouched.json.event.meals, [{ id: 'dinner', label: '', limit: '', locations: [] }]);
});

test('each meal has its own limit, and a full event still takes people just for a meal', async () => {
  addEvent({
    slug: 'busy-meet', capacity: 1,
    meal_options: [{ id: 'lunch', label: null, limit: 1 }, { id: 'dinner', label: null, limit: null }],
  });
  for (const username of ['one', 'two', 'three']) {
    await addUser({ username, totp_secret: SHARED_SECRET });
  }
  const [one, two, three] = [browser(), browser(), browser()];
  await signIn(one, 'one');
  await signIn(two, 'two');
  await signIn(three, 'three');
  const rsvpTo = (b, meals) => b.call(rsvp, { method: 'POST', body: { slug: 'busy-meet', going: true, meals } });

  // One takes the only space; the event is full, but lunch still has a place.
  const whole = await rsvpTo(one, []);
  assert.equal(whole.json.event.rsvp, 'full');
  assert.deepEqual(whole.json.event.meals.map((meal) => [meal.id, meal.limit, meal.left]), [['lunch', 1, 1], ['dinner', null, null]]);
  assert.equal((await rsvpTo(two, [])).json.error, 'event_full');
  const lunch = await rsvpTo(two, ['lunch']);
  assert.equal(lunch.status, 200);
  assert.equal(lunch.json.event.going, 1, 'only the whole-event attendee counts as going');
  assert.equal(lunch.json.event.meals[0].left, 0);

  // Lunch is now full; dinner has no limit.
  const refused = await rsvpTo(three, ['lunch', 'dinner']);
  assert.equal(refused.status, 409);
  assert.equal(refused.json.error, 'meal_full');
  assert.equal((await rsvpTo(three, ['dinner'])).status, 200);
  // Someone already at lunch keeps their place when adding dinner, but
  // cannot take the whole event's space while it is full.
  assert.equal((await rsvpTo(two, ['lunch', 'dinner'])).status, 200);
  assert.equal((await rsvpTo(two, [])).json.error, 'event_full');
  // With RSVPs closed, nobody new joins and nobody takes a space, but
  // someone going can still change their meals.
  const row = db.table('gftvevents_events').find((r) => r.slug === 'busy-meet');
  row.rsvp_open = false;
  await addUser({ username: 'four', totp_secret: SHARED_SECRET });
  const four = browser();
  await signIn(four, 'four');
  assert.equal((await rsvpTo(four, ['dinner'])).json.error, 'rsvp_closed');
  assert.equal((await rsvpTo(three, [])).json.error, 'rsvp_closed');
  const switched = await rsvpTo(three, ['dinner', 'lunch']);
  assert.equal(switched.json.error, 'meal_full', 'the meal limits still hold');
  assert.equal((await rsvpTo(two, ['dinner'])).status, 200);
  assert.deepEqual((await rsvpTo(three, ['lunch'])).json.event.viewer.meals, ['lunch']);
  assert.equal((await rsvpTo(one, ['dinner'])).status, 200, 'whole event to just a meal frees a space');
  row.rsvp_open = true;

  // When the space frees up, a meal-only attendee can move to the whole event.
  await one.call(rsvp, { method: 'POST', body: { slug: 'busy-meet', going: false } });
  const moved = await rsvpTo(two, []);
  assert.equal(moved.status, 200);
  assert.equal(moved.json.event.going, 1);
  assert.deepEqual(moved.json.event.viewer.meals, []);
});

test('an editor sets a custom link, is told when it is taken, and saves ticket tiers', async () => {
  addEvent({ slug: 'taken-link' });
  await addUser({ username: 'boss', totp_secret: SHARED_SECRET, is_editor: true, is_approved: true });
  const editor = browser();
  await signIn(editor, 'boss');
  const base = {
    title: 'Tiered Con', description: 'About.', descriptionZh: '关于。', kind: 'convention', status: 'published',
    timezone: 'Asia/Singapore', startDate: '2030-01-01', priceType: 'paid', currency: 'SGD', priceMin: '5',
  };
  const taken = await editor.call(manage, { method: 'POST', body: { action: 'create', event: { ...base, slug: 'taken-link' } } });
  assert.equal(taken.status, 409);
  assert.equal(taken.json.error, 'slug_taken');
  const made = await editor.call(manage, { method: 'POST', body: { action: 'create', event: { ...base, slug: 'My Own Link', priceMin: '5' } } });
  assert.equal(made.status, 400, 'a slug with spaces is refused, the form tidies it first');
  const created = await editor.call(manage, { method: 'POST', body: { action: 'create', event: { ...base, slug: 'my-own-link', priceMin: '5' } } });
  assert.equal(created.json.event.slug, 'my-own-link');
  const id = created.json.event.id;

  // The form asks first whether a link is free; the event's own counts.
  assert.equal((await editor.call(manage, { query: { checkSlug: 'taken-link', id } })).json.free, false);
  assert.equal((await editor.call(manage, { query: { checkSlug: 'my-own-link', id } })).json.free, true);
  assert.equal((await editor.call(manage, { query: { checkSlug: 'Taken-Link' } })).json.free, false);
  assert.equal((await editor.call(manage, { query: { checkSlug: 'unused-link' } })).json.free, true);

  // Renaming onto a link in use is refused; a free one moves the event.
  const clash = await editor.call(manage, { method: 'POST', body: { action: 'update', id, event: { ...created.json.event, slug: 'taken-link' } } });
  assert.equal(clash.json.error, 'slug_taken');
  const moved = await editor.call(manage, { method: 'POST', body: { action: 'update', id, event: { ...created.json.event, slug: 'taken-link-k3x9q2ab' } } });
  assert.equal(moved.json.event.slug, 'taken-link-k3x9q2ab');

  const tiers = [
    { name: 'Day', price: '45', benefits: 'Entry' },
    { name: 'Weekend', price: '80', benefits: 'All days', includesPrevious: true, previousDisplay: 'reference' },
  ];
  const tiered = await editor.call(manage, { method: 'POST', body: { action: 'update', id, event: { ...moved.json.event, tiersEnabled: true, ticketTiers: tiers } } });
  assert.equal(tiered.status, 200, JSON.stringify(tiered.json));
  assert.equal(tiered.json.event.priceMin, '45');
  assert.equal(tiered.json.event.priceMax, '80');
  const badTier = await editor.call(manage, { method: 'POST', body: { action: 'update', id, event: { ...tiered.json.event, ticketTiers: [...tiers, { name: 'Sponsor' }] } } });
  assert.equal(badTier.json.field, 'tierPrice');
  assert.equal(badTier.json.tier, 2);

  const page = await browser().call(detail, { query: { slug: 'taken-link-k3x9q2ab' } });
  assert.deepEqual(page.json.event.tiers.map((tier) => [tier.name, tier.price, tier.includesTier]), [['Day', 45, null], ['Weekend', 80, 'Day']]);
  assert.deepEqual(page.json.event.price, { type: 'paid', min: 45, max: 80, currency: 'SGD', note: null });
});

test('drafts and cancelled events cannot be joined', async () => {
  addEvent({ slug: 'draft-one', status: 'draft' });
  addEvent({ slug: 'cancelled-one', status: 'cancelled' });
  await addUser({ username: 'fox', totp_secret: SHARED_SECRET });
  const b = browser();
  await signIn(b, 'fox');
  assert.equal((await b.call(rsvp, { method: 'POST', body: { slug: 'draft-one', going: true } })).status, 404);
  assert.equal((await b.call(rsvp, { method: 'POST', body: { slug: 'cancelled-one', going: true } })).json.error, 'rsvp_closed');
});

// ---------------------------------------------------------------------------
// Managing events
// ---------------------------------------------------------------------------

test('members cannot manage; editors create and edit; only admins delete', async () => {
  await addUser({ username: 'member', totp_secret: SHARED_SECRET });
  await addUser({ username: 'editor', totp_secret: SHARED_SECRET, is_editor: true });
  await addUser({ username: 'admin', totp_secret: SHARED_SECRET, is_admin: true });

  const mem = browser();
  await signIn(mem, 'member');
  const no = await mem.call(manage);
  assert.equal(no.status, 403);
  assert.equal(no.json.error, 'manage_only');

  const ed = browser();
  await signIn(ed, 'editor');
  const made = await ed.call(manage, {
    method: 'POST',
    body: {
      action: 'create',
      event: { title: 'Mega Con', description: 'About the con.', descriptionZh: '关于大会。', kind: 'convention', status: 'published', timezone: 'Asia/Singapore', startDate: '2030-01-01', startTime: '10:00', priceType: 'free', staffNotes: 'budget 5k', created_by: 'forged' },
    },
  });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  assert.equal(made.json.event.slug, 'mega-con');
  assert.equal(made.json.event.staffNotes, 'budget 5k');
  assert.deepEqual(leaks(made.json), []);
  const row = db.table('gftvevents_events').find((e) => e.slug === 'mega-con');
  assert.notEqual(row.created_by, 'forged');

  // The same title again gets the next free address, since the form has no
  // address field; an address the caller chose is refused when it is taken.
  const again = { title: 'Mega Con', description: 'About the con.', descriptionZh: '关于大会。', kind: 'convention', status: 'draft', startDate: '2030-01-01', priceType: 'free' };
  const second = await ed.call(manage, { method: 'POST', body: { action: 'create', event: again } });
  assert.equal(second.status, 200, JSON.stringify(second.json));
  assert.equal(second.json.event.slug, 'mega-con-2');
  const third = await ed.call(manage, { method: 'POST', body: { action: 'create', event: again } });
  assert.equal(third.json.event.slug, 'mega-con-3');
  const dup = await ed.call(manage, { method: 'POST', body: { action: 'create', event: { ...again, slug: 'mega-con' } } });
  assert.equal(dup.json.error, 'slug_taken');
  for (const extra of [second, third]) {
    db.table('gftvevents_events').splice(db.table('gftvevents_events').findIndex((e) => e.id === extra.json.event.id), 1);
  }

  // A new title keeps the address, so the event's page never moves.
  const renamed = await ed.call(manage, { method: 'POST', body: { action: 'update', id: row.id, event: { ...made.json.event, slug: undefined, title: 'Mega Con Renamed' } } });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.json));
  assert.equal(renamed.json.event.slug, 'mega-con');
  assert.equal(renamed.json.event.title, 'Mega Con Renamed');

  const bad = await ed.call(manage, { method: 'POST', body: { action: 'update', id: row.id, event: { title: '', kind: 'convention', status: 'draft', priceType: 'free' } } });
  assert.equal(bad.json.error, 'invalid_field');
  assert.equal(bad.json.field, 'title');

  // A bad field in a location says which location.
  const badPlace = await ed.call(manage, {
    method: 'POST',
    body: { action: 'update', id: row.id, event: { ...made.json.event, locations: [{ label: 'event', venueName: 'Hall' }, { label: 'meeting', mapsUrl: 'ftp://x' }] } },
  });
  assert.equal(badPlace.json.field, 'mapsUrl');
  assert.equal(badPlace.json.location, 1);


  // The public page has none of the editor-only fields.
  const pub = await browser().call(detail, { query: { slug: 'mega-con' } });
  assert.equal(JSON.stringify(pub.json).includes('budget 5k'), false);

  assert.equal((await ed.call(manage, { method: 'POST', body: { action: 'delete', id: row.id } })).json.error, 'admin_only');
  const ad = browser();
  await signIn(ad, 'admin');
  assert.equal((await ad.call(manage, { method: 'POST', body: { action: 'delete', id: row.id } })).status, 200);
  assert.equal(db.table('gftvevents_events').length, 0);
});

test('an editor role revoked on gftv.asia takes effect on the next request', async () => {
  const id = await addUser({ username: 'editor', totp_secret: SHARED_SECRET, is_editor: true });
  const ed = browser();
  await signIn(ed, 'editor');
  assert.equal((await ed.call(manage)).status, 200);
  db.table('gftvhello_users').find((u) => u.id === id).is_editor = false;
  assert.equal((await ed.call(manage)).status, 403);
  db.table('gftvhello_users').find((u) => u.id === id).is_approved = false;
  assert.equal((await ed.call(sessionRoute)).json.signedIn, false);
});

// ---------------------------------------------------------------------------
// Telegram
// ---------------------------------------------------------------------------

function update(text, chatId = 4242) {
  return { message: { chat: { id: chatId, type: 'private' }, from: { username: 'foxgram' }, text } };
}

test('the webhook refuses calls without the secret token header', async () => {
  const b = browser();
  const none = await b.call(webhook, { method: 'POST', body: update('/start'), headers: {} });
  assert.equal(none.status, 401);
  const wrong = await b.call(webhook, { method: 'POST', body: update('/start'), headers: { 'x-telegram-bot-api-secret-token': 'nope' } });
  assert.equal(wrong.status, 401);
  assert.equal(sent.length, 0);
});

test('linking Telegram from the account page, then signing in with it', async () => {
  const userId = await addUser({ username: 'tgfox', totp_secret: SHARED_SECRET });
  const b = browser();
  await signIn(b, 'tgfox');
  const link = await b.call(security, { method: 'POST', body: { action: 'telegram-link' } });
  assert.match(link.json.url, /^https:\/\/t\.me\/HelloEventsTestBot\?start=/);
  const token = new URL(link.json.url).searchParams.get('start');

  const hook = await browser().call(webhook, { method: 'POST', body: update(`/start ${token}`), headers: { 'x-telegram-bot-api-secret-token': 'test_webhook_secret' } });
  assert.equal(hook.status, 200);
  assert.equal(db.table('gftvevents_telegram_links')[0].user_id, userId);
  assert.equal(db.table('gftvevents_telegram_links')[0].chat_id, 4242);

  // A spent link token does nothing the second time.
  sent = [];
  await browser().call(webhook, { method: 'POST', body: update(`/start ${token}`, 9999), headers: { 'x-telegram-bot-api-secret-token': 'test_webhook_secret' } });
  assert.match(sent[0].body.text, /expired or was already used/);

  sent = [];
  const again = browser();
  const r2 = await again.call(login, { method: 'POST', body: { identifier: 'tgfox', password: PASSWORD } });
  assert.equal(r2.json.methods.telegram, true);
  await again.call(verify, { method: 'POST', body: { challenge: r2.json.challenge, method: 'telegram-send' } });
  const message = sent.find((m) => m.url.endsWith('/sendRichMessage'));
  assert.ok(message, 'sent with sendRichMessage');
  assert.equal('parse_mode' in message.body, false);
  assert.match(message.body.rich_message.markdown, /## Sign-in code/);
  const code = message.body.rich_message.markdown.match(/`(\d{6})`/)[1];
  const v = await again.call(verify, { method: 'POST', body: { challenge: r2.json.challenge, method: 'telegram', code } });
  assert.equal(v.status, 200);
  const sec = await again.call(security);
  assert.equal(sec.json.telegram.linked, true);
  assert.equal(JSON.stringify(sec.json).includes('4242'), false, 'chat id never sent');
});

test('the last second factor cannot be removed', async () => {
  const id = await addUser({ username: 'solo', totp_secret: null });
  db.table('gftvevents_telegram_links').push({ user_id: id, chat_id: 1, telegram_username: 'solo', linked_at: new Date().toISOString() });
  const b = browser();
  const r = await b.call(login, { method: 'POST', body: { identifier: 'solo', password: PASSWORD } });
  await b.call(verify, { method: 'POST', body: { challenge: r.json.challenge, method: 'telegram-send' } });
  const code = sent[0].body.rich_message.markdown.match(/`(\d{6})`/)[1];
  await b.call(verify, { method: 'POST', body: { challenge: r.json.challenge, method: 'telegram', code } });
  const unlink = await b.call(security, { method: 'POST', body: { action: 'telegram-unlink', password: PASSWORD } });
  assert.equal(unlink.status, 409);
  assert.equal(unlink.json.error, 'last_factor');
});

test('the cleanup cron needs its secret', async () => {
  const b = browser();
  assert.equal((await b.call(cleanup, { headers: {} })).status, 401);
  const ok = await b.call(cleanup, { headers: { authorization: 'Bearer cron-test' } });
  assert.equal(ok.status, 200);
  assert.equal(typeof ok.json.swept.sessions, 'number');
  assert.equal(ORIGIN, 'https://events.globalfurry.tv');
});
