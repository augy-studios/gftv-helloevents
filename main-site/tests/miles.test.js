// HelloMiles (migrations/030) and self check-in by location, end to end
// against the in-memory database: earning for 2FA methods and ID checks once
// (including what people had from before), for tickets marked Paid (converted
// through SGD, at the event's earn rate) and for checking in at a free event;
// spending them at checkout under the organisers' cap and the event's
// redemption rate; and getting them back. migrations/031: the rates are set
// per event, by admins only.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { browser } from './harness.js';
import { createFakeDb } from './fake-db.js';

const { useTestClient } = await import('../api/_lib/supabase.js');
const { useTestRates, readRates, floorMoney } = await import('../api/_lib/fx.js');
const { totpAt } = await import('../api/_lib/totp.js');
const rules = await import('../api/_lib/event-rules.js');
const miles = await import('../api/_lib/miles.js');
const checkinRules = await import('../api/_lib/checkin.js');
const route = async (path) => (await import(`../api/${path}.js`)).default;
const login = await route('auth/login');
const verify = await route('auth/verify');
const rsvp = await route('events/rsvp');
const checkout = await route('events/checkout');
const payment = await route('events/payment');
const selfCheckin = await route('events/checkin');
const manage = await route('manage/events');
const doorCheckin = await route('manage/checkin');
const myMiles = await route('me/miles');

const SHARED_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const PASSWORD = 'correct horse battery';
// Somewhere in Singapore, and about 1.1 km north of it.
const SPOT = { lat: 1.3048, lng: 103.8318 };
const FAR = { lat: 1.3148, lng: 103.8318 };
let db;

beforeEach(() => {
  db = createFakeDb();
  useTestClient(db);
  useTestRates({ MYR: 3.5, JPY: 115 });
});

afterEach(() => {
  useTestRates(null);
});

async function signedIn(username, over = {}) {
  await db.from('gftvhello_users').insert({
    username,
    display_name: username,
    email: `${username}@example.com`,
    password_hash: await bcrypt.hash(PASSWORD, 4),
    is_approved: true,
    totp_secret: SHARED_SECRET,
    ...over,
  });
  const b = browser();
  const r = await b.call(login, { method: 'POST', body: { identifier: username, password: PASSWORD } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const v = await b.call(verify, { method: 'POST', body: { challenge: r.json.challenge, method: 'totp', code: totpAt(SHARED_SECRET) } });
  assert.equal(v.status, 200, JSON.stringify(v.json));
  return b;
}

const QR_PATH = `qr/${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}/abcdefghijklmnopqrstuv.png`;

function addEvent(over = {}) {
  const row = {
    id: crypto.randomUUID(),
    slug: 'paid-con',
    title: 'Paid Con',
    status: 'published',
    starts_at: new Date(Date.now() + 7 * 86400_000).toISOString(),
    description: 'About.',
    description_zh: '关于。',
    price_type: 'paid',
    currency: 'SGD',
    price_min: 40,
    payment_methods: ['onsite', 'link'],
    payment_link: 'https://pay.example.com/paid-con',
    payment_qr_path: QR_PATH,
    miles_offset_on: true,
    miles_offset_max: 10,
    ...over,
  };
  db.from('gftvevents_events').insert(row).then(() => {});
  return row;
}

function accountId(username) {
  const staff = db.table('gftvhello_users').find((row) => row.username === username);
  return db.table('gftvevents_accounts').find((row) => row.staff_user_id === staff.id).id;
}

function ledger(username) {
  const id = accountId(username);
  return db.table('gftvevents_miles').filter((row) => row.account_id === id);
}

function give(username, amount, source = 'id_check') {
  db.table('gftvevents_miles').push({ account_id: accountId(username), source, amount, event_id: null, basis: null, created_at: new Date().toISOString() });
}

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

test('a HelloMile is a cent of SGD: what an offset is worth, and the most that fits under the cap', () => {
  // S$40 ticket, cap S$10, plenty of HelloMiles: 1000 of them take S$10 off.
  assert.equal(miles.maxMilesFor(40, 1, 10, 5000), 1000);
  assert.equal(miles.offsetFor(1000, 1, 40, 10, 'SGD'), 10);
  // Fewer than that: what they have.
  assert.equal(miles.maxMilesFor(40, 1, 10, 250), 250);
  assert.equal(miles.offsetFor(250, 1, 40, 10, 'SGD'), 2.5);
  // A cheap ticket: only enough to cover it.
  assert.equal(miles.maxMilesFor(4, 1, 10, 5000), 400);
  // RM at 3.5 a dollar: the S$10 cap is RM35.
  assert.equal(miles.maxMilesFor(140, 3.5, 10, 5000), 1000);
  assert.equal(miles.offsetFor(1000, 3.5, 140, 10, 'MYR'), 35);
  // Yen has no cents: rounded down to whole yen.
  assert.equal(floorMoney(1150.7, 'JPY'), 1150);
  // The uwuCurrency API's list, read as rates per SGD.
  assert.deepEqual(readRates([{ quote: 'MYR', rate: 3.4 }, { quote: 'B4D', rate: 1 }, { quote: 'JPY', rate: -1 }]), { MYR: 3.4, SGD: 1 });
});

test('the HelloMiles tab saves its three settings, within their limits', () => {
  const form = { title: 'Meet', kind: 'furmeet', description: 'A', descriptionZh: 'B', status: 'published', timezone: 'Asia/Singapore', startDate: '2030-01-01', priceType: 'paid', priceMin: '10', currency: 'SGD' };
  const saved = rules.validateEvent({ ...form, milesOffsetOn: true, milesOffsetMax: '12.5', milesCheckin: '250' });
  assert.equal(saved.ok, true);
  assert.equal(saved.fields.miles_offset_on, true);
  assert.equal(saved.fields.miles_offset_max, 12.5);
  assert.equal(saved.fields.miles_checkin, 250);
  assert.equal(rules.validateEvent({ ...form, milesCheckin: '1001' }).field, 'milesCheckin');
  assert.equal(rules.validateEvent({ ...form, milesCheckin: '2.5' }).field, 'milesCheckin');
  assert.equal(rules.validateEvent({ ...form, milesOffsetMax: '-1' }).field, 'milesOffsetMax');
  // A page from before HelloMiles keeps what is stored.
  assert.equal('miles_offset_on' in rules.validateEvent(form).fields, false);
});

test('an event\'s own rates (migrations/031): 0 to 10 earned per S$1 in halves, 1 to 100 HelloMiles for S$1 off', () => {
  const form = { title: 'Meet', kind: 'furmeet', description: 'A', descriptionZh: 'B', status: 'published', timezone: 'Asia/Singapore', startDate: '2030-01-01', priceType: 'paid', priceMin: '10', currency: 'SGD' };
  const saved = rules.validateEvent({ ...form, milesEarnRate: '2.5', milesRedeemRate: '50' });
  assert.equal(saved.ok, true);
  assert.equal(saved.fields.miles_earn_rate, 2.5);
  assert.equal(saved.fields.miles_redeem_rate, 50);
  assert.equal(rules.validateEvent({ ...form, milesEarnRate: '0' }).fields.miles_earn_rate, 0);
  assert.equal(rules.validateEvent({ ...form, milesEarnRate: '1.2' }).field, 'milesEarnRate');
  assert.equal(rules.validateEvent({ ...form, milesEarnRate: '10.5' }).field, 'milesEarnRate');
  assert.equal(rules.validateEvent({ ...form, milesEarnRate: '' }).field, 'milesEarnRate');
  assert.equal(rules.validateEvent({ ...form, milesRedeemRate: '0' }).field, 'milesRedeemRate');
  assert.equal(rules.validateEvent({ ...form, milesRedeemRate: '101' }).field, 'milesRedeemRate');
  assert.equal(rules.validateEvent({ ...form, milesRedeemRate: '20.5' }).field, 'milesRedeemRate');
  // Unset or out of range when stored: the usual 5 and 100.
  assert.equal(miles.earnRateOf({}), 5);
  assert.equal(miles.redeemRateOf({}), 100);
  assert.equal(miles.redeemRateOf({ miles_redeem_rate: 20 }), 20);
  // A ticket paid before migrations/031 keeps 1 a dollar.
  assert.equal(miles.ticketEarnRateOf({ payment_miles_earn_rate: null }), 1);
  assert.equal(miles.ticketEarnRateOf({ payment_miles_earn_rate: 2.5 }), 2.5);
  // 2.5 a dollar on S$7.30: 18.25, rounded down.
  assert.equal(miles.earnedFor(7.3, 2.5), 18);
  // 20 HelloMiles for S$1 off: S$10 off a S$40 ticket takes 200 of them.
  assert.equal(miles.maxMilesFor(40, 1, 10, 5000, 20), 200);
  assert.equal(miles.offsetFor(200, 1, 40, 10, 'SGD', 20), 10);
  assert.equal(miles.offsetFor(50, 1, 40, 10, 'SGD', 20), 2.5);
});

test('a position counts within the radius plus up to 100 m of the phone\'s own accuracy', () => {
  const row = { checkin_lat: SPOT.lat, checkin_lng: SPOT.lng, checkin_radius: 100 };
  assert.equal(checkinRules.locationCheck(row, { ...SPOT, accuracy: 10 }).ok, true);
  const far = checkinRules.locationCheck(row, { ...FAR, accuracy: 10 });
  assert.equal(far.error, 'location_too_far');
  assert.ok(far.distance > 1000);
  // A wildly inaccurate phone gets no more than 100 m of slack.
  assert.equal(checkinRules.locationCheck(row, { ...FAR, accuracy: 5000 }).ok, false);
  assert.equal(checkinRules.locationCheck({}, SPOT).error, 'location_not_set');
  assert.equal(checkinRules.locationCheck(row, { lat: 'x', lng: 1 }).error, 'location_invalid');
});

// ---------------------------------------------------------------------------
// Earning
// ---------------------------------------------------------------------------

test('2FA methods and an ID check earn once each, backdated, and keep their HelloMiles if removed', async () => {
  const fox = await signedIn('fox');
  // The authenticator from gftv.asia was there before HelloMiles.
  let answer = await fox.call(myMiles);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  assert.equal(answer.json.balance, 100);
  assert.deepEqual(answer.json.history.map((row) => [row.kind, row.amount]), [['totp', 100]]);
  assert.equal(answer.json.mileSgd, 0.01);
  // Opening it again gives nothing more.
  assert.equal((await fox.call(myMiles)).json.balance, 100);

  // Passing an ID check: 500, once.
  const id = accountId('fox');
  const account = db.table('gftvevents_accounts').find((row) => row.id === id);
  account.id_verified_providers = ['helloid'];
  answer = await fox.call(myMiles);
  assert.equal(answer.json.balance, 600);
  await miles.awardIdCheck(id);
  assert.equal((await fox.call(myMiles)).json.balance, 600);

  // The authenticator removed (on gftv.asia): the HelloMiles stay, and
  // adding it back earns nothing more.
  const staff = db.table('gftvhello_users').find((row) => row.username === 'fox');
  staff.totp_secret = null;
  assert.equal((await fox.call(myMiles)).json.balance, 600);
  staff.totp_secret = SHARED_SECRET;
  assert.equal((await fox.call(myMiles)).json.balance, 600);
});

test('a ticket marked Paid earns 5 HelloMiles per S$1, converted from other currencies, and loses it when unticked', async () => {
  const sgd = addEvent({ miles_offset_on: false });
  const myr = addEvent({ slug: 'kl-con', title: 'KL Con', currency: 'MYR', price_min: 70, miles_offset_on: false });
  const buyer = await signedIn('buyer');
  const editor = await signedIn('editor', { is_editor: true });
  await buyer.call(rsvp, { method: 'POST', body: { slug: 'paid-con', going: true, payment: { method: 'link' } } });
  await buyer.call(rsvp, { method: 'POST', body: { slug: 'kl-con', going: true, payment: { method: 'link' } } });
  const confirm = (event, paid) => editor.call(manage, { method: 'POST', body: { action: 'payment-confirm', id: event.id, username: 'buyer', staff: true, paid } });

  assert.equal((await confirm(sgd, true)).status, 200);
  assert.equal(ledger('buyer').find((row) => row.source === `spend:${sgd.id}`).amount, 200);
  // RM70 at RM3.50 a dollar is S$20.
  await confirm(myr, true);
  assert.equal(ledger('buyer').find((row) => row.source === `spend:${myr.id}`).amount, 100);
  const answer = await buyer.call(myMiles);
  assert.equal(answer.json.balance, 100 + 200 + 100);
  assert.ok(answer.json.history.some((row) => row.kind === 'spend' && row.event.slug === 'kl-con'));

  // What it earned is given back (for the "Payment confirmed" notice), and
  // again when nothing changed.
  const stored = db.table('gftvevents_attendees').find((row) => row.event_id === sgd.id && row.user_id === accountId('buyer'));
  assert.equal(await miles.awardSpend(accountId('buyer'), sgd.id, stored), 200);
  assert.equal(await miles.awardSpend(accountId('buyer'), sgd.id, { ...stored, payment_status: 'submitted' }), 0);

  // Unticked: gone again.
  await confirm(sgd, false);
  assert.equal(ledger('buyer').some((row) => row.source === `spend:${sgd.id}`), false);
});

test('tickets already marked Paid before HelloMiles earn theirs when the account opens, at the 1 a dollar of then', async () => {
  const event = addEvent({ miles_offset_on: false });
  const buyer = await signedIn('buyer');
  await buyer.call(rsvp, { method: 'POST', body: { slug: 'paid-con', going: true, payment: { method: 'link' } } });
  const row = db.table('gftvevents_attendees').find((each) => each.event_id === event.id);
  row.payment_status = 'paid';
  assert.equal(ledger('buyer').some((each) => each.source.startsWith('spend:')), false);
  assert.equal((await buyer.call(myMiles)).json.balance, 140);
});

test('only admins change an event\'s rates; editors\' saves keep what is stored', async () => {
  const event = addEvent({ miles_offset_on: false });
  const editor = await signedIn('editor', { is_editor: true });
  const admin = await signedIn('admin', { is_editor: true, is_admin: true });
  const form = (await editor.call(manage, { query: { id: event.id } })).json.event;
  assert.equal(form.milesEarnRate, '5');
  assert.equal(form.milesRedeemRate, '100');
  const row = db.table('gftvevents_events').find((each) => each.id === event.id);

  const edited = await editor.call(manage, { method: 'POST', body: { action: 'update', id: event.id, event: { ...form, milesEarnRate: '10', milesRedeemRate: '1' } } });
  assert.equal(edited.status, 200, JSON.stringify(edited.json));
  assert.equal(row.miles_earn_rate, 5);
  assert.equal(row.miles_redeem_rate, 100);

  const saved = await admin.call(manage, { method: 'POST', body: { action: 'update', id: event.id, event: { ...form, milesEarnRate: '2', milesRedeemRate: '50' } } });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.equal(row.miles_earn_rate, 2);
  assert.equal(row.miles_redeem_rate, 50);
  assert.equal(saved.json.event.milesEarnRate, '2');
  // Out of range is refused, even for an admin.
  const bad = await admin.call(manage, { method: 'POST', body: { action: 'update', id: event.id, event: { ...form, milesRedeemRate: '500' } } });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.field, 'milesRedeemRate');
});

test('a ticket keeps the earn rate it was marked Paid at; unticking and ticking again takes the new one', async () => {
  const event = addEvent({ miles_offset_on: false, miles_earn_rate: 2 });
  const buyer = await signedIn('buyer');
  const editor = await signedIn('editor', { is_editor: true });
  await buyer.call(rsvp, { method: 'POST', body: { slug: 'paid-con', going: true, payment: { method: 'link' } } });
  const confirm = (paid) => editor.call(manage, { method: 'POST', body: { action: 'payment-confirm', id: event.id, username: 'buyer', staff: true, paid } });
  const spend = () => ledger('buyer').find((row) => row.source === `spend:${event.id}`);
  const ticket = db.table('gftvevents_attendees').find((each) => each.event_id === event.id);

  await confirm(true);
  assert.equal(ticket.payment_miles_earn_rate, 2);
  assert.equal(spend().amount, 80);
  // The rate changes: what the ticket earned stays, even after a sync or ticking Paid again.
  db.table('gftvevents_events').find((each) => each.id === event.id).miles_earn_rate = 10;
  await buyer.call(myMiles);
  await confirm(true);
  assert.equal(ticket.payment_miles_earn_rate, 2);
  assert.equal(spend().amount, 80);
  // Unticked and ticked again: the rate of now.
  await confirm(false);
  assert.equal(ticket.payment_miles_earn_rate, null);
  await confirm(true);
  assert.equal(spend().amount, 400);
  // An earn rate of 0 earns nothing.
  db.table('gftvevents_events').find((each) => each.id === event.id).miles_earn_rate = 0;
  await confirm(false);
  await confirm(true);
  assert.equal(spend(), undefined);
});

// ---------------------------------------------------------------------------
// Spending
// ---------------------------------------------------------------------------

test('HelloMiles take up to the cap off a ticket at checkout, and come back when the RSVP goes', async () => {
  const event = addEvent();
  const buyer = await signedIn('buyer');
  const editor = await signedIn('editor', { is_editor: true });
  give('buyer', 1900);

  // Checkout shows the balance and what the event takes.
  let view = (await buyer.call(checkout, { query: { slug: 'paid-con' } })).json.checkout;
  assert.deepEqual(view.miles, { balance: 2000, accepted: true, maxSgd: 10, mileSgd: 0.01, rates: { SGD: 1 } });

  // Not on a ticket paid on the day.
  const onsite = await buyer.call(rsvp, { method: 'POST', body: { slug: 'paid-con', going: true, payment: { method: 'onsite', miles: 500 } } });
  assert.equal(onsite.json.error, 'miles_method');
  assert.equal((await buyer.call(rsvp, { method: 'POST', body: { slug: 'paid-con', going: true, payment: { method: 'link', miles: -1 } } })).json.error, 'bad_request');

  // Asking for more than the cap uses only what fits: 1000 for S$10.
  const reserved = await buyer.call(rsvp, { method: 'POST', body: { slug: 'paid-con', going: true, payment: { method: 'link', miles: 5000 } } });
  assert.equal(reserved.status, 200, JSON.stringify(reserved.json));
  const row = db.table('gftvevents_attendees').find((each) => each.event_id === event.id);
  assert.equal(row.payment_miles, 1000);
  assert.equal(row.payment_miles_offset, 10);
  assert.equal(row.payment_amount, 40);
  assert.equal(ledger('buyer').find((each) => each.source === `redeem:${event.id}`).amount, -1000);
  view = (await buyer.call(checkout, { query: { slug: 'paid-con' } })).json.checkout;
  assert.equal(view.miles.balance, 1000);
  assert.equal(view.viewer.payment.due, 30);
  assert.equal(view.viewer.payment.miles, 1000);
  assert.equal(view.viewer.payment.milesOffset, 10);

  // The organisers see it, and Paid earns on the S$30 actually paid, 5 a dollar.
  const list = (await editor.call(manage, { query: { id: event.id } })).json.attendees;
  assert.equal(list[0].payment.miles, 1000);
  assert.equal(list[0].payment.milesOffset, 10);
  await editor.call(manage, { method: 'POST', body: { action: 'payment-confirm', id: event.id, username: 'buyer', staff: true, paid: true } });
  assert.equal(ledger('buyer').find((each) => each.source === `spend:${event.id}`).amount, 150);

  // Taken back: the 1000 come back, and the 150 earned go.
  await buyer.call(rsvp, { method: 'POST', body: { slug: 'paid-con', going: false } });
  assert.equal(ledger('buyer').some((each) => each.source === `redeem:${event.id}` || each.source === `spend:${event.id}`), false);
  assert.equal((await buyer.call(myMiles)).json.balance, 2000);
});

test('HelloMiles need the organisers to take them, enough of them, and come back when switching to paying on the day', async () => {
  addEvent({ miles_offset_on: false });
  const buyer = await signedIn('buyer');
  const off = await buyer.call(rsvp, { method: 'POST', body: { slug: 'paid-con', going: true, payment: { method: 'link', miles: 100 } } });
  assert.equal(off.json.error, 'miles_not_accepted');

  const event = db.table('gftvevents_events').find((each) => each.slug === 'paid-con');
  event.miles_offset_on = true;
  // Their 100 for the authenticator are enough for S$1 off.
  const reserved = await buyer.call(rsvp, { method: 'POST', body: { slug: 'paid-con', going: true, payment: { method: 'link', miles: 100 } } });
  assert.equal(reserved.status, 200, JSON.stringify(reserved.json));
  const row = db.table('gftvevents_attendees').find((each) => each.event_id === event.id);
  assert.equal(row.payment_miles_offset, 1);

  const switched = await buyer.call(payment, { method: 'POST', body: { slug: 'paid-con', action: 'method', method: 'onsite' } });
  assert.equal(switched.status, 200, JSON.stringify(switched.json));
  assert.equal(row.payment_miles, null);
  assert.equal(row.payment_miles_offset, null);
  assert.equal(switched.json.checkout.miles.balance, 100);
});

test('an event\'s redemption rate sets what HelloMiles take off, shown at checkout and on the event page', async () => {
  const event = addEvent({ miles_redeem_rate: 20, miles_earn_rate: 1 });
  const buyer = await signedIn('buyer');
  give('buyer', 900);
  const view = (await buyer.call(checkout, { query: { slug: 'paid-con' } })).json.checkout;
  assert.equal(view.miles.mileSgd, 0.05);
  // S$10 cap at 20 a dollar: 200 of their 1000.
  const reserved = await buyer.call(rsvp, { method: 'POST', body: { slug: 'paid-con', going: true, payment: { method: 'link', miles: 5000 } } });
  assert.equal(reserved.status, 200, JSON.stringify(reserved.json));
  assert.deepEqual(reserved.json.event.miles, { accepted: true, maxSgd: 10, milesPerSgd: 20, checkin: 0, earnRate: 1 });
  const row = db.table('gftvevents_attendees').find((each) => each.event_id === event.id);
  assert.equal(row.payment_miles, 200);
  assert.equal(row.payment_miles_offset, 10);
  // A later change of rate leaves what was taken off.
  db.table('gftvevents_events').find((each) => each.id === event.id).miles_redeem_rate = 100;
  const after = (await buyer.call(checkout, { query: { slug: 'paid-con' } })).json.checkout;
  assert.equal(after.viewer.payment.milesOffset, 10);
  assert.equal(after.viewer.payment.miles, 200);
});

test('a ticket HelloMiles cover whole is paid at once, keeping the event\'s earn rate', async () => {
  const event = addEvent({ price_min: 5 });
  const buyer = await signedIn('buyer');
  give('buyer', 900);
  const reserved = await buyer.call(rsvp, { method: 'POST', body: { slug: 'paid-con', going: true, payment: { method: 'link', miles: 5000 } } });
  assert.equal(reserved.status, 200, JSON.stringify(reserved.json));
  const row = db.table('gftvevents_attendees').find((each) => each.event_id === event.id);
  assert.equal(row.payment_miles, 500);
  assert.equal(row.payment_status, 'paid');
  assert.equal(row.payment_miles_earn_rate, 5);
  assert.deepEqual(reserved.json.event.viewer.payment, { method: 'link', status: 'paid' });
});

// ---------------------------------------------------------------------------
// Checking in at a free event
// ---------------------------------------------------------------------------

test('checking in by location at a free event earns its HelloMiles; too far is refused; undoing takes them back', async () => {
  const event = addEvent({
    slug: 'free-meet', title: 'Free Meet', price_type: 'free', price_min: null, payment_methods: [], payment_link: null, miles_offset_on: false,
    starts_at: new Date(Date.now() - 3600_000).toISOString(), ends_at: new Date(Date.now() + 3 * 3600_000).toISOString(),
    self_checkin_on: true, self_checkin_methods: ['qr', 'location'], checkin_lat: SPOT.lat, checkin_lng: SPOT.lng, checkin_radius: 100, miles_checkin: 250,
  });
  const fox = await signedIn('fox');
  const editor = await signedIn('editor', { is_editor: true });
  const going = await fox.call(rsvp, { method: 'POST', body: { slug: 'free-meet', going: true } });
  assert.equal(going.status, 200, JSON.stringify(going.json));
  assert.deepEqual(going.json.event.viewer.selfCheckin, { methods: ['location'], wifiPeer: null });
  assert.deepEqual(going.json.event.miles, { accepted: false, maxSgd: null, milesPerSgd: null, checkin: 250, earnRate: null });

  const far = await fox.call(selfCheckin, { method: 'POST', body: { slug: 'free-meet', position: { ...FAR, accuracy: 20 } } });
  assert.equal(far.status, 400);
  assert.equal(far.json.error, 'location_too_far');
  assert.ok(far.json.distance > 1000);

  const near = await fox.call(selfCheckin, { method: 'POST', body: { slug: 'free-meet', position: { ...SPOT, accuracy: 20 } } });
  assert.equal(near.status, 200, JSON.stringify(near.json));
  assert.equal(near.json.miles, 250);
  const attendee = db.table('gftvevents_attendees').find((each) => each.event_id === event.id);
  assert.equal(attendee.checked_in_how, 'location');
  assert.equal(ledger('fox').find((row) => row.source === `checkin:${event.id}`).amount, 250);
  // Nothing about where they were is kept.
  assert.equal(JSON.stringify(db.table('gftvevents_audit_logs')).includes(String(SPOT.lat)), false);

  // The organiser undoes it: the HelloMiles go.
  const undone = await editor.call(doorCheckin, { method: 'POST', body: { action: 'undo', id: event.id, rsvpNumber: attendee.rsvp_number } });
  assert.equal(undone.status, 200, JSON.stringify(undone.json));
  assert.equal(ledger('fox').some((row) => row.source === `checkin:${event.id}`), false);

  // Location switched off: refused.
  const settings = await editor.call(doorCheckin, { method: 'POST', body: { action: 'beacon', id: event.id, on: true, methods: ['qr', 'wifi'] } });
  assert.deepEqual(settings.json, { ok: true, selfCheckin: true, methods: ['qr', 'wifi'], spotSet: true, radius: 100 });
  const refused = await fox.call(selfCheckin, { method: 'POST', body: { slug: 'free-meet', position: { ...SPOT, accuracy: 20 } } });
  assert.equal(refused.json.error, 'self_checkin_method_off');
  assert.equal((await editor.call(doorCheckin, { method: 'POST', body: { action: 'beacon', id: event.id, on: true, methods: [] } })).status, 400);

  // Same wifi: the organisers' page checks them in with the code the phone
  // sent, as 'wifi', and the HelloMiles come again.
  const code = checkinRules.attendeeCode(event.id, accountId('fox'), attendee.rsvp_number);
  const wifi = await editor.call(doorCheckin, { method: 'POST', body: { action: 'checkin', id: event.id, code, how: 'wifi' } });
  assert.equal(wifi.status, 200, JSON.stringify(wifi.json));
  assert.equal(attendee.checked_in_how, 'wifi');
  assert.equal(ledger('fox').find((row) => row.source === `checkin:${event.id}`).amount, 250);
});

test('a paid event gives no check-in HelloMiles', async () => {
  const event = addEvent({ payment_methods: ['onsite'], self_checkin_on: true, self_checkin_methods: ['location'], checkin_lat: SPOT.lat, checkin_lng: SPOT.lng });
  const fox = await signedIn('fox');
  await fox.call(rsvp, { method: 'POST', body: { slug: 'paid-con', going: true, payment: { method: 'onsite' } } });
  const near = await fox.call(selfCheckin, { method: 'POST', body: { slug: 'paid-con', position: { ...SPOT, accuracy: 5 } } });
  assert.equal(near.status, 200, JSON.stringify(near.json));
  assert.equal(near.json.miles, 0);
  assert.equal(ledger('fox').some((row) => row.source === `checkin:${event.id}`), false);
});
