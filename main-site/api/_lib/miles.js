// HelloMiles (migrations/030): HelloEvents' own points. They never expire.
//
// One HelloMile is worth S$0.01 when spent (MILES_PER_SGD = 100 a dollar,
// the same as KrisShop's 100 KrisFlyer miles to S$1), unless an admin sets
// an event's own redemption rate (migrations/031, 1 to 100 HelloMiles for
// S$1 off its tickets). Everything is pegged to SGD: an amount in another
// currency is converted at the day's rate (fx.js), so they work the same
// whatever an event is priced in.
//
// Earned, each a row of gftvevents_miles by source:
//   factor:totp | factor:passkey | factor:telegram | factor:email
//     FACTOR_MILES each, once per account, ever. Telegram and email count
//     once 2FA is on (only then are they a second step). Removing a method
//     keeps them; adding it again earns nothing more.
//   id_check        ID_CHECK_MILES, once, for passing any ID check.
//   spend:<event>   the event's earn rate (5 unless an admin sets 0 to 10,
//                   migrations/031; 1 for tickets paid before that) for
//                   every S$1 actually paid for the ticket (not the part
//                   HelloMiles took off), rounded down, once an organiser
//                   marks it Paid; gone again if Paid is unticked or the RSVP
//                   goes. The rate is kept with the ticket when it is marked
//                   Paid (payment_miles_earn_rate), so a later change to the
//                   event's rate does not change it.
//   checkin:<event> what a free event's organisers set (0 to
//                   CHECKIN_MILES_MAX), for being checked in; gone again if
//                   the check-in is undone.
// Spent:
//   redeem:<event>  negative: HelloMiles put towards a ticket paid by link
//                   or QR code, at an event that takes them, up to its cap in
//                   SGD per ticket. Given back if the RSVP goes, or the ticket
//                   is switched to paying on the day.
//
// syncMiles adds whatever someone has but has not been given yet (methods
// and checks from before HelloMiles, tickets already paid, an award missed
// while the exchange rates could not be reached), so it is run whenever
// their account or a checkout page opens. A balance is the sum of the rows.

import { database, TABLES } from './supabase.js';
import { loadAccount } from './users.js';
import { methodsFor, hasSecondFactor } from './factors.js';
import { rateFor, currencyDigits } from './fx.js';
import { FACTOR_MILES, ID_CHECK_MILES, checkinMilesOf, offsetSettings, offsetFor, maxMilesFor, earnRateOf, ticketEarnRateOf, earnedFor } from './miles-rules.js';
import { milesOffsetOf, storedTiers, tierCurrency, ONLINE_METHODS } from './event-rules.js';

export {
  MILES_PER_SGD, FACTOR_MILES, ID_CHECK_MILES, CHECKIN_MILES_DEFAULT, CHECKIN_MILES_MAX, OFFSET_MAX_DEFAULT, OFFSET_MAX_LIMIT,
  REDEEM_RATE_MIN, REDEEM_RATE_MAX, EARN_RATE_DEFAULT, LEGACY_EARN_RATE, EARN_RATE_MAX,
  checkinMilesOf, offsetSettings, offsetFor, maxMilesFor, redeemRateOf, earnRateOf, ticketEarnRateOf, earnedFor,
} from './miles-rules.js';

// More than anyone could hold, to keep a sent number sane.
const MILES_WANTED_LIMIT = 100_000_000;
const FACTORS = ['totp', 'passkey', 'telegram', 'email'];
const SOURCE = /^(spend|checkin|redeem):([0-9a-f-]{36})$/;

function duplicate(error) {
  if (!error) {
    return false;
  }
  return error.code === '23505';
}

function round2(amount) {
  return Math.round(amount * 100) / 100;
}

// Adds a row unless the account has one from this source already. Returns
// whether it was added.
async function addOnce(accountId, source, amount, { eventId = null, basis = null } = {}) {
  if (!Number.isInteger(amount) || amount === 0) {
    return false;
  }
  const { error } = await database().from(TABLES.miles).insert({ account_id: accountId, source, amount, event_id: eventId, basis });
  if (duplicate(error)) {
    return false;
  }
  if (error) {
    throw error;
  }
  return true;
}

async function removeRow(accountId, source) {
  const { error } = await database().from(TABLES.miles).delete().eq('account_id', accountId).eq('source', source);
  if (error) {
    throw error;
  }
}

// Every row of someone's ledger, newest first.
export async function milesRows(accountId) {
  const { data, error } = await database()
    .from(TABLES.miles)
    .select('source, amount, event_id, basis, created_at')
    .eq('account_id', accountId)
    .order('created_at', { ascending: false });
  if (error) {
    throw error;
  }
  if (!Array.isArray(data)) {
    return [];
  }
  return data;
}

export function balanceOf(rows) {
  return rows.reduce((sum, row) => sum + Number(row.amount), 0);
}

// The event a row is about, from its source, or null.
export function sourceEvent(source) {
  const match = SOURCE.exec(String(source));
  if (!match) {
    return null;
  }
  return match[2];
}

// What a row is for, for the account page: totp, passkey, telegram, email,
// id_check, spend, checkin or redeem.
export function sourceKind(source) {
  const text = String(source);
  if (text.startsWith('factor:')) {
    return text.slice('factor:'.length);
  }
  const match = SOURCE.exec(text);
  if (match) {
    return match[1];
  }
  return text;
}

// The ways in and the ID check, once each: from what the account has now.
async function syncAccount(userId) {
  const user = await loadAccount(userId, { withSecrets: true });
  if (!user) {
    return;
  }
  const methods = await methodsFor(user);
  const twoFactor = hasSecondFactor(methods, user);
  // Telegram and email are a second step only once 2FA is on.
  const has = { totp: methods.totp, passkey: methods.passkey, telegram: false, email: false };
  if (twoFactor) {
    has.telegram = methods.telegram;
    has.email = methods.emailCodes;
  }
  for (const factor of FACTORS) {
    if (has[factor]) {
      await addOnce(userId, `factor:${factor}`, FACTOR_MILES);
    }
  }
  if (Array.isArray(user.idVerified) && user.idVerified.length > 0) {
    await addOnce(userId, 'id_check', ID_CHECK_MILES);
  }
}

// HelloMiles for passing an ID check, from the place that records it.
export async function awardIdCheck(accountId) {
  await addOnce(accountId, 'id_check', ID_CHECK_MILES);
}

// The money actually paid for a ticket (what HelloMiles took off is not),
// and the text it is worked out on, so a row is only redone when the
// ticket changes, not with every move of the rates.
function spendBasis(stored) {
  const amount = Number(stored.payment_amount);
  if (!Number.isFinite(amount)) {
    return null;
  }
  let currency = 'SGD';
  if (typeof stored.payment_currency === 'string' && stored.payment_currency !== '') {
    currency = stored.payment_currency.toUpperCase();
  }
  const cash = Math.max(0, round2(amount - milesOffsetOf(stored)));
  return { cash, currency, text: `${cash.toFixed(currencyDigits(currency))} ${currency}` };
}

async function spendRow(accountId, eventId) {
  const { data, error } = await database()
    .from(TABLES.miles)
    .select('amount, basis')
    .eq('account_id', accountId)
    .eq('source', `spend:${eventId}`)
    .maybeSingle();
  if (error) {
    throw error;
  }
  return data;
}

// The HelloMiles a ticket marked Paid earns: its earn rate (kept with it
// when it was marked Paid, paidColumns) for every S$1 paid, rounded down.
// stored: the attendee row's payment columns. existing: the spend row
// already there (undefined to look it up). When the rates cannot be
// reached, nothing changes, and syncMiles tries again later.
//
// Returns the HelloMiles the ticket now earns (0 for none, such as a ticket
// not paid), or null when the rates could not be reached to work it out.
export async function awardSpend(accountId, eventId, stored, existing = undefined) {
  if (!stored || stored.payment_status !== 'paid') {
    return 0;
  }
  const basis = spendBasis(stored);
  if (!basis) {
    return 0;
  }
  let row = existing;
  if (row === undefined) {
    row = await spendRow(accountId, eventId);
  }
  if (row && row.basis === basis.text) {
    return Number(row.amount);
  }
  const rate = await rateFor(basis.currency);
  if (rate === null) {
    return null;
  }
  const miles = earnedFor(basis.cash / rate, ticketEarnRateOf(stored));
  const source = `spend:${eventId}`;
  if (miles <= 0) {
    if (row) {
      await removeRow(accountId, source);
    }
    return 0;
  }
  if (row) {
    const { error } = await database().from(TABLES.miles).update({ amount: miles, basis: basis.text }).eq('account_id', accountId).eq('source', source);
    if (error) {
      throw error;
    }
    return miles;
  }
  await addOnce(accountId, source, miles, { eventId, basis: basis.text });
  return miles;
}

export async function revokeSpend(accountId, eventId) {
  await removeRow(accountId, `spend:${eventId}`);
}

// Every ticket of theirs marked Paid, earned or brought up to date.
async function syncSpend(userId) {
  const { data, error } = await database()
    .from(TABLES.attendees)
    .select('event_id, payment_status, payment_amount, payment_currency, payment_miles_offset, payment_miles_earn_rate')
    .eq('user_id', userId)
    .eq('payment_status', 'paid');
  if (error) {
    throw error;
  }
  if (!Array.isArray(data) || data.length === 0) {
    return;
  }
  const rows = await milesRows(userId);
  const bySource = new Map(rows.map((row) => [row.source, row]));
  for (const ticket of data) {
    let existing = bySource.get(`spend:${ticket.event_id}`);
    if (existing === undefined) {
      existing = null;
    }
    await awardSpend(userId, ticket.event_id, ticket, existing);
  }
}

// Everything someone has earned and not been given yet.
export async function syncMiles(userId) {
  await syncAccount(userId);
  await syncSpend(userId);
}

// On being checked in (by an organiser or by themselves): row needs id,
// price_type and miles_checkin.
export async function awardCheckin(row, accountId) {
  if (!row || row.price_type !== 'free') {
    return;
  }
  const miles = checkinMilesOf(row);
  if (miles <= 0) {
    return;
  }
  await addOnce(accountId, `checkin:${row.id}`, miles, { eventId: row.id });
}

export async function revokeCheckin(accountId, eventId) {
  await removeRow(accountId, `checkin:${eventId}`);
}

// Spending -----------------------------------------------------------------------

// The currencies an event's tickets are priced in.
function ticketCurrencies(row) {
  const codes = new Set();
  if (row.currency) {
    codes.add(String(row.currency).toUpperCase());
  }
  for (const tier of storedTiers(row)) {
    const code = tierCurrency(row, tier);
    if (code) {
      codes.add(String(code).toUpperCase());
    }
  }
  if (codes.size === 0) {
    codes.add('SGD');
  }
  return [...codes];
}

// The HelloMiles part of the checkout page: { balance, accepted, maxSgd,
// rates: { currency: per SGD } (a currency left out cannot be paid with
// them now), spent: what they put on this ticket }.
export async function checkoutMiles(row, accountId, stored) {
  await syncMiles(accountId);
  const rows = await milesRows(accountId);
  const settings = offsetSettings(row);
  const rates = {};
  if (settings.on) {
    for (const code of ticketCurrencies(row)) {
      const rate = await rateFor(code);
      if (rate !== null) {
        rates[code] = rate;
      }
    }
  }
  let spent = 0;
  if (stored && Number.isInteger(stored.payment_miles)) {
    spent = stored.payment_miles;
  }
  return { balance: balanceOf(rows), accepted: settings.on, maxSgd: settings.maxSgd, mileSgd: 1 / settings.milesPerSgd, rates, spent };
}

// The HelloMiles a checkout asks to use: a whole number, 0 for none, or
// null when it is not one.
export function readMilesWanted(value) {
  if (value === undefined || value === null || value === 0 || value === false) {
    return 0;
  }
  if (!Number.isInteger(value) || value < 0 || value > MILES_WANTED_LIMIT) {
    return null;
  }
  return value;
}

// Puts up to `wanted` HelloMiles towards a ticket about to be reserved:
// { ok: true, columns } (the payment columns with the HelloMiles on them;
// a ticket they cover whole is paid already) or { ok: false, error }.
// Spent at once, under a lock (gftvevents_miles_redeem); refundMiles gives
// them back if the RSVP does not go through.
export async function redeemForTicket(row, accountId, columns, wanted) {
  if (!wanted) {
    return { ok: true, columns, spent: 0 };
  }
  const settings = offsetSettings(row);
  if (!settings.on) {
    return { ok: false, error: 'miles_not_accepted' };
  }
  if (!ONLINE_METHODS.includes(columns.payment_method)) {
    return { ok: false, error: 'miles_method' };
  }
  const amount = Number(columns.payment_amount);
  let currency = 'SGD';
  if (columns.payment_currency) {
    currency = String(columns.payment_currency).toUpperCase();
  }
  const rate = await rateFor(currency);
  if (rate === null) {
    return { ok: false, error: 'miles_rates_unavailable' };
  }
  // Anything earned and not given yet counts, as it does on the page.
  await syncMiles(accountId);
  const balance = balanceOf(await milesRows(accountId));
  const miles = Math.min(wanted, maxMilesFor(amount, rate, settings.maxSgd, balance, settings.milesPerSgd));
  const offset = offsetFor(miles, rate, amount, settings.maxSgd, currency, settings.milesPerSgd);
  if (miles <= 0 || offset <= 0) {
    return { ok: false, error: 'miles_not_enough' };
  }
  const { data, error } = await database().rpc('gftvevents_miles_redeem', { p_account_id: accountId, p_event_id: row.id, p_miles: miles });
  if (error) {
    throw error;
  }
  if (String(data) !== 'ok') {
    return { ok: false, error: 'miles_not_enough' };
  }
  const next = { ...columns, payment_miles: miles, payment_miles_offset: offset };
  // Nothing left to pay: there is nothing for an organiser to check.
  if (round2(amount - offset) <= 0) {
    Object.assign(next, paidColumns(row));
  }
  return { ok: true, columns: next, spent: miles };
}

// Gives back what was spent on an event's ticket, if anything.
export async function refundMiles(accountId, eventId) {
  await removeRow(accountId, `redeem:${eventId}`);
}

// An event being deleted: everyone's spent HelloMiles go back.
export async function refundEventMiles(eventId) {
  const { error } = await database().from(TABLES.miles).delete().eq('source', `redeem:${eventId}`);
  if (error) {
    throw error;
  }
}

// An RSVP going away (taken back, or removed by an editor): what it spent
// comes back, and what it earned goes.
export async function milesForLeaving(accountId, eventId) {
  await refundMiles(accountId, eventId);
  await revokeSpend(accountId, eventId);
  await revokeCheckin(accountId, eventId);
}

// The columns of a ticket being marked Paid: when, and the event's earn rate
// then, which the ticket keeps (migrations/031). row needs miles_earn_rate.
export function paidColumns(row, paidBy = undefined) {
  const columns = { payment_status: 'paid', paid_at: new Date().toISOString(), payment_miles_earn_rate: earnRateOf(row) };
  if (paidBy !== undefined) {
    columns.paid_by = paidBy;
  }
  return columns;
}

// The columns that say a ticket has no HelloMiles on it.
export const NO_MILES = Object.freeze({ payment_miles: null, payment_miles_offset: null });
