// Check-in at the door (migrations/027).
//
// Two kinds of code, both signed with crypto.js keyedHash so neither can be
// made up:
//
//   An attendee's code   "ghe1.<event id>.<RSVP ID>.<signature>", shown as a
//                        QR code on the event page to the person going. The
//                        signature covers their account too, so a code only
//                        ever checks in the person it was made for; a new
//                        RSVP (a new RSVP ID) makes a new code. Organisers
//                        scan it on the check-in page (/checkin).
//   The beacon's code    while an organiser has self check-in on, the
//                        check-in page shows a QR code of the event's address
//                        with ?checkin=<window>.<signature> (made a few hours
//                        ahead, so it keeps changing offline). The window is
//                        the 30-second stretch it was made in, so the QR code
//                        changes every 30 seconds, and a code is taken for
//                        BEACON_WINDOWS_ACCEPTED windows (5 minutes: enough
//                        to sign in first), so a photo of it sent away soon
//                        stops working. Scanning it with a phone's camera
//                        opens the event page, which checks its holder in.

import { keyedHash, safeEqual } from './crypto.js';
import { siteUrl } from './env.js';

export const BEACON_WINDOW_SECONDS = 30;
const BEACON_WINDOWS_ACCEPTED = 10;
const SIGNATURE_LENGTH = 22;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ATTENDEE_CODE = new RegExp(`^ghe1\\.(${UUID})\\.(\\d{1,9})\\.([A-Za-z0-9_-]{${SIGNATURE_LENGTH}})$`, 'i');
const BEACON_CODE = /^(\d{1,12})\.([A-Za-z0-9_-]{22})$/;

function attendeeSignature(eventId, userId, rsvpNumber) {
  return keyedHash('checkin-attendee', `${eventId}:${userId}:${rsvpNumber}`).slice(0, SIGNATURE_LENGTH);
}

// The code for one person going, or null without an RSVP ID.
export function attendeeCode(eventId, userId, rsvpNumber) {
  if (!Number.isInteger(rsvpNumber)) {
    return null;
  }
  return `ghe1.${eventId}.${rsvpNumber}.${attendeeSignature(eventId, userId, rsvpNumber)}`;
}

// A scanned attendee code taken apart: { eventId, rsvpNumber, signature },
// or null when it is not one.
export function readAttendeeCode(text) {
  const match = ATTENDEE_CODE.exec(String(text).trim());
  if (!match) {
    return null;
  }
  return { eventId: match[1].toLowerCase(), rsvpNumber: Number(match[2]), signature: match[3] };
}

// Whether a read code was made for this attendee (their account).
export function attendeeCodeMatches(code, userId) {
  return safeEqual(code.signature, attendeeSignature(code.eventId, userId, code.rsvpNumber));
}

function windowAt(time) {
  return Math.floor(time / (BEACON_WINDOW_SECONDS * 1000));
}

function beaconSignature(eventId, window) {
  return keyedHash('checkin-beacon', `${eventId}:${window}`).slice(0, SIGNATURE_LENGTH);
}

// The beacon's codes from now on, each with the address its QR code carries
// and the 30 seconds it is shown for, made ahead so the check-in page keeps
// changing them with no connection. -> [{ url, from, until }]
export const BEACON_AHEAD_HOURS = 4;

export function beaconCodesAhead(eventId, slug, now = Date.now(), hours = BEACON_AHEAD_HOURS) {
  const first = windowAt(now);
  const count = Math.ceil((hours * 3600) / BEACON_WINDOW_SECONDS);
  const codes = [];
  for (let window = first; window < first + count; window += 1) {
    const code = `${window}.${beaconSignature(eventId, window)}`;
    codes.push({
      url: `${siteUrl()}/e/${slug}?checkin=${code}`,
      from: new Date(window * BEACON_WINDOW_SECONDS * 1000).toISOString(),
      until: new Date((window + 1) * BEACON_WINDOW_SECONDS * 1000).toISOString(),
    });
  }
  return codes;
}

// Whether a beacon code is this event's, and recent enough.
export function beaconCodeValid(eventId, text, now = Date.now()) {
  const match = BEACON_CODE.exec(String(text).trim());
  if (!match) {
    return false;
  }
  const window = Number(match[1]);
  const current = windowAt(now);
  if (window > current || window <= current - BEACON_WINDOWS_ACCEPTED) {
    return false;
  }
  return safeEqual(match[2], beaconSignature(eventId, window));
}

// Self check-in's ways (migrations/030): 'qr' (the beacon above), 'wifi' and
// 'location', in that order.
export const SELF_CHECKIN_METHODS = Object.freeze(['qr', 'wifi', 'location']);

export function selfCheckinMethods(row) {
  if (!row || !Array.isArray(row.self_checkin_methods)) {
    return ['qr'];
  }
  return SELF_CHECKIN_METHODS.filter((method) => row.self_checkin_methods.includes(method));
}

// Same wifi: the name the organisers' check-in page takes on the PeerJS
// broker, which attendees' phones connect to (js/wifi-checkin.js). Made from
// the event id with the site's key, so only people going and the organisers
// learn it, and nobody can guess it to take it first.
export function wifiPeerId(eventId) {
  return `ghe-${keyedHash('checkin-wifi', String(eventId)).slice(0, 24).replace(/[^A-Za-z0-9]/g, 'x')}`;
}

// Location: the distance in metres between two points (haversine).
export function distanceMetres(from, to) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const earth = 6371000;
  const dLat = radians(to.lat - from.lat);
  const dLng = radians(to.lng - from.lng);
  const half = Math.sin(dLat / 2) ** 2 + Math.cos(radians(from.lat)) * Math.cos(radians(to.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.min(1, Math.sqrt(half)));
}

// How much of a phone's own stated accuracy is allowed on top of the
// radius: a phone indoors is often 20 to 60 metres out.
export const LOCATION_SLACK_MAX = 100;

// Whether a position is within the event's check-in spot: { ok: true,
// distance } or { ok: false, error } (location_not_set, location_invalid,
// location_too_far with the distance).
export function locationCheck(row, position) {
  if (typeof row.checkin_lat !== 'number' || typeof row.checkin_lng !== 'number') {
    return { ok: false, error: 'location_not_set' };
  }
  if (!position || typeof position !== 'object') {
    return { ok: false, error: 'location_invalid' };
  }
  const lat = Number(position.lat);
  const lng = Number(position.lng);
  const accuracy = Number(position.accuracy);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return { ok: false, error: 'location_invalid' };
  }
  let slack = 0;
  if (Number.isFinite(accuracy) && accuracy > 0) {
    slack = Math.min(accuracy, LOCATION_SLACK_MAX);
  }
  let radius = Number(row.checkin_radius);
  if (!Number.isFinite(radius) || radius <= 0) {
    radius = 100;
  }
  const distance = Math.round(distanceMetres({ lat: row.checkin_lat, lng: row.checkin_lng }, { lat, lng }));
  if (distance > radius + slack) {
    return { ok: false, error: 'location_too_far', distance };
  }
  return { ok: true, distance };
}
