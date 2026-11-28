// HelloMiles' fixed numbers and sums (migrations/030, miles.js), kept apart
// from the ledger so the serializers can use them without the database.

import { floorMoney } from './fx.js';
import { EARN_RATE_MAX, REDEEM_RATE_MIN, REDEEM_RATE_MAX } from './event-rules.js';

export { EARN_RATE_MAX, REDEEM_RATE_MIN, REDEEM_RATE_MAX };

// The usual rates (migrations/031 lets admins set an event's own):
// MILES_PER_SGD HelloMiles make S$1 off, and EARN_RATE_DEFAULT are earned for
// every S$1 paid. A ticket marked Paid before migrations/031 keeps the
// LEGACY_EARN_RATE it earned then.
export const MILES_PER_SGD = 100;
export const EARN_RATE_DEFAULT = 5;
export const LEGACY_EARN_RATE = 1;
export const FACTOR_MILES = 100;
export const ID_CHECK_MILES = 500;
export const CHECKIN_MILES_DEFAULT = 100;
export const CHECKIN_MILES_MAX = 1000;
export const OFFSET_MAX_DEFAULT = 10;
export const OFFSET_MAX_LIMIT = 10000;

// The HelloMiles a free event gives for being checked in.
export function checkinMilesOf(row) {
  const miles = Number(row.miles_checkin);
  if (!Number.isInteger(miles) || miles < 0) {
    return CHECKIN_MILES_DEFAULT;
  }
  return Math.min(miles, CHECKIN_MILES_MAX);
}

// The HelloMiles that make S$1 off at this event (migrations/031).
export function redeemRateOf(row) {
  const rate = Number(row.miles_redeem_rate);
  if (!Number.isInteger(rate) || rate < REDEEM_RATE_MIN || rate > REDEEM_RATE_MAX) {
    return MILES_PER_SGD;
  }
  return rate;
}

// An earn rate as kept: 0 to EARN_RATE_MAX in steps of 0.5, or null.
function earnRateFrom(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const rate = Number(value);
  if (!Number.isFinite(rate) || rate < 0 || rate > EARN_RATE_MAX || !Number.isInteger(rate * 2)) {
    return null;
  }
  return rate;
}

// The HelloMiles this event's paid tickets earn for every whole S$1 paid
// (migrations/031).
export function earnRateOf(row) {
  const rate = earnRateFrom(row.miles_earn_rate);
  if (rate === null) {
    return EARN_RATE_DEFAULT;
  }
  return rate;
}

// The earn rate a ticket keeps from when it was marked Paid; one paid before
// migrations/031 keeps the 1 it earned then.
export function ticketEarnRateOf(stored) {
  const rate = earnRateFrom(stored.payment_miles_earn_rate);
  if (rate === null) {
    return LEGACY_EARN_RATE;
  }
  return rate;
}

// What `cash` SGD paid earns at `rate` per S$1: whole HelloMiles, rounded
// down.
export function earnedFor(cashSgd, rate) {
  return Math.floor(cashSgd * rate + 1e-9);
}

// Whether tickets can be paid with HelloMiles, the cap in SGD per ticket,
// and the HelloMiles that make S$1 off.
export function offsetSettings(row) {
  let max = Number(row.miles_offset_max);
  if (!Number.isFinite(max) || max < 0) {
    max = OFFSET_MAX_DEFAULT;
  }
  let on = false;
  if (row.miles_offset_on === true && row.price_type === 'paid') {
    on = true;
  }
  return { on, maxSgd: Math.min(max, OFFSET_MAX_LIMIT), milesPerSgd: redeemRateOf(row) };
}

// What `miles` HelloMiles take off a ticket of `amount` in `currency`, at
// `rate` (of currency per SGD), under a cap of maxSgd, when milesPerSgd make
// S$1: rounded down to what the currency writes.
export function offsetFor(miles, rate, amount, maxSgd, currency, milesPerSgd = MILES_PER_SGD) {
  const value = Math.min(amount, maxSgd * rate, (miles / milesPerSgd) * rate);
  return Math.max(0, floorMoney(value, currency));
}

// The most HelloMiles that can go on a ticket of `amount`: enough to reach
// the cap or the whole amount, whichever is less (and no more than the
// balance).
export function maxMilesFor(amount, rate, maxSgd, balance, milesPerSgd = MILES_PER_SGD) {
  const reach = Math.min(amount, maxSgd * rate);
  const needed = Math.ceil((reach / rate) * milesPerSgd - 1e-9);
  return Math.max(0, Math.min(balance, needed));
}
