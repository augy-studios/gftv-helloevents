// HelloMiles' fixed numbers and sums (migrations/030, miles.js), kept apart
// from the ledger so the serializers can use them without the database.

import { floorMoney } from './fx.js';

export const MILES_PER_SGD = 100;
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

// Whether tickets can be paid with HelloMiles, and the cap in SGD per ticket.
export function offsetSettings(row) {
  let max = Number(row.miles_offset_max);
  if (!Number.isFinite(max) || max < 0) {
    max = OFFSET_MAX_DEFAULT;
  }
  let on = false;
  if (row.miles_offset_on === true && row.price_type === 'paid') {
    on = true;
  }
  return { on, maxSgd: Math.min(max, OFFSET_MAX_LIMIT) };
}

// What `miles` HelloMiles take off a ticket of `amount` in `currency`, at
// `rate` (of currency per SGD), under a cap of maxSgd: rounded down to what
// the currency writes.
export function offsetFor(miles, rate, amount, maxSgd, currency) {
  const value = Math.min(amount, maxSgd * rate, (miles / MILES_PER_SGD) * rate);
  return Math.max(0, floorMoney(value, currency));
}

// The most HelloMiles that can go on a ticket of `amount`: enough to reach
// the cap or the whole amount, whichever is less (and no more than the
// balance).
export function maxMilesFor(amount, rate, maxSgd, balance) {
  const reach = Math.min(amount, maxSgd * rate);
  const needed = Math.ceil((reach / rate) * MILES_PER_SGD - 1e-9);
  return Math.max(0, Math.min(balance, needed));
}
