// Exchange rates for HelloMiles (migrations/030), which are pegged to SGD:
// 1 HelloMile is S$0.01, and an amount in any other currency is converted
// through SGD at the day's rate.
//
// The rates come from the uwuCurrency API (augy-studios/currency-converter,
// api.currency.uwuapps.org): GET /v2/rates?base=SGD answers a list of
// { date, base, quote, rate }, rate being how many of quote one SGD buys,
// for about 160 currencies. No key is needed.
//
// They are kept for RATES_FRESH_MS in this instance's memory and in
// gftvevents_fx_rates, so each function instance asks at most a few times a
// day. When the API cannot be reached, the copy in the database is used for
// up to RATES_STALE_MS; past that (or with none), rateFor answers null and
// HelloMiles cannot be spent on a ticket in another currency until it is
// back. SGD itself never needs a rate.

import { database, TABLES } from './supabase.js';
import { errorDetail } from './http.js';

export const RATES_URL = 'https://api.currency.uwuapps.org/v2/rates?base=SGD';
const RATES_FRESH_MS = 6 * 3600_000;
const RATES_STALE_MS = 14 * 24 * 3600_000;
const FETCH_TIMEOUT_MS = 5000;
const CURRENCY = /^[A-Z]{3}$/;

let cached = null; // { rates, fetchedAt }
let testRates = null;

// Tests: fixed rates ({ MYR: 3.4, ... } per SGD), or null to go back.
export function useTestRates(rates) {
  testRates = rates;
  cached = null;
}

// { CODE: rate } from what the API answers: its list, or an object of
// rates. Anything that is not a positive number is left out.
export function readRates(body) {
  const rates = {};
  let entries = [];
  if (Array.isArray(body)) {
    entries = body.map((row) => {
      if (!row || typeof row !== 'object') {
        return [null, null];
      }
      return [row.quote, row.rate];
    });
  } else if (body && typeof body === 'object' && body.rates && typeof body.rates === 'object') {
    entries = Object.entries(body.rates);
  }
  for (const [code, rate] of entries) {
    const value = Number(rate);
    if (typeof code === 'string' && CURRENCY.test(code.toUpperCase()) && Number.isFinite(value) && value > 0) {
      rates[code.toUpperCase()] = value;
    }
  }
  rates.SGD = 1;
  return rates;
}

async function storedRates() {
  const { data, error } = await database().from(TABLES.fxRates).select('rates, fetched_at').eq('base', 'SGD').maybeSingle();
  if (error || !data || !data.rates) {
    return null;
  }
  return { rates: data.rates, fetchedAt: new Date(data.fetched_at).getTime() };
}

async function fetchRates() {
  const response = await fetch(RATES_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { accept: 'application/json' } });
  if (!response.ok) {
    throw new Error(`rates ${response.status}`);
  }
  const rates = readRates(await response.json());
  if (Object.keys(rates).length < 2) {
    throw new Error('rates empty');
  }
  return rates;
}

function fresh(copy, now) {
  if (copy === null) {
    return false;
  }
  return now - copy.fetchedAt < RATES_FRESH_MS;
}

// Every rate per SGD, or null when there is no usable copy.
export async function sgdRates(now = Date.now()) {
  if (testRates !== null) {
    return { SGD: 1, ...testRates };
  }
  if (fresh(cached, now)) {
    return cached.rates;
  }
  const stored = await storedRates();
  if (fresh(stored, now)) {
    cached = stored;
    return stored.rates;
  }
  try {
    const rates = await fetchRates();
    cached = { rates, fetchedAt: now };
    const { error } = await database().from(TABLES.fxRates).upsert({ base: 'SGD', rates, fetched_at: new Date(now).toISOString() });
    if (error) {
      console.warn('[helloevents] exchange rates not saved:', error.message);
    }
    return rates;
  } catch (cause) {
    console.warn('[helloevents] exchange rates could not be fetched:', errorDetail(cause));
  }
  if (stored !== null && now - stored.fetchedAt < RATES_STALE_MS) {
    cached = stored;
    return stored.rates;
  }
  return null;
}

// How many of currency one SGD buys, or null when that is not known.
export async function rateFor(currency) {
  let code = 'SGD';
  if (typeof currency === 'string' && currency !== '') {
    code = currency.toUpperCase();
  }
  if (code === 'SGD') {
    return 1;
  }
  const rates = await sgdRates();
  if (!rates) {
    return null;
  }
  const rate = Number(rates[code]);
  if (!Number.isFinite(rate) || rate <= 0) {
    return null;
  }
  return rate;
}

// The decimal places a currency's amounts are written with (2 for SGD, 0
// for JPY), from the runtime's own list.
export function currencyDigits(currency) {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
  } catch {
    return 2;
  }
}

// An amount rounded down to what the currency writes.
export function floorMoney(amount, currency) {
  const scale = 10 ** currencyDigits(currency);
  return Math.floor(amount * scale + 1e-9) / scale;
}
