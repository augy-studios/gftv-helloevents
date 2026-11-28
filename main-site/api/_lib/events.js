// Event queries. Public reads always go through releasedFilter, so a draft
// or an event whose release time has not come never leaves the database for
// a public request; the serializers then pick the fields each caller may see.

import { database, TABLES } from './supabase.js';
import { releasedFilter, isSlug, storedMeals, volunteerDiscountActive, lepakOffered, searchGroups, sellsTiers, tiersLimited } from './event-rules.js';
import { CONTACT_PRESETS, storedContactFields } from '../../js/contact-fields.js';

// "going" on cards and pages counts the people coming to the whole event,
// who take its spaces (gftvevents_full_attendees, migrations/009); people
// coming only for a meal are counted per meal on the event page.
//
// The feed needs no description, address, online link, price note or staff
// notes, so it does not even fetch them.
export const CARD_COLUMNS =
  'id, slug, title, kind, summary, status, publish_at, starts_at, ends_at, start_time_tbc, end_time_tbc, timezone, dates_hidden, ' +
  'is_online, venue_name, city, country, cover_image_path, price_type, price_min, price_max, currency, ' +
  'price_hidden, capacity, rsvp_open, gftvevents_full_attendees(count)';

export const DETAIL_COLUMNS =
  `${CARD_COLUMNS}, price_note, description, description_zh, venue_address, locations, address_attendees_only, online_url, ` +
  'organiser_name, external_url, meal_options, tiers_enabled, ticket_tiers, ' +
  'volunteers_wanted, volunteer_discount_enabled, volunteer_discount_from, volunteer_discount_type, volunteer_discount_value, ' +
  'timetable_view, timetable_rooms, timetable_items, external_url_label, external_url_custom_label, cross_border, ' +
  'payment_methods, payment_link, payment_qr_path, payment_instructions, lepak_enabled, lepak_limit, lepak_label, contact_fields, contact_rule, ' +
  'fursuiters_asked, registration_enabled, registration_fields, organiser_chat_ids, id_check_providers, id_check_door, self_checkin_on, ' +
  'entry_qr_mode, entry_qr_audience, entry_qr_show, entry_qr_hours, ' +
  // migrations/030: HelloMiles, and the ways to check yourself in.
  'miles_offset_on, miles_offset_max, miles_checkin, self_checkin_methods, checkin_lat, checkin_lng, checkin_radius, ' +
  // migrations/031: the event's own HelloMiles rates.
  'miles_earn_rate, miles_redeem_rate';

// The edit form's columns (serialize.js managedEvent). No stored timestamps:
// the form shows none, and nothing here reads them.
export const MANAGE_COLUMNS = `${DETAIL_COLUMNS}, staff_notes, cover_source_image_id, cover_crop`;

export const FEED_PAGE = 24;

// One page of the public feed.
// when: "upcoming" (not over yet, soonest first), "past" (most recent first),
// "tba" (dates not announced yet). kind: a KINDS value or "" for all.
// words: a search's words (event-rules.js searchWords), each to be found in
// the title, summary, venue, city, country or organiser; [] for no search.
export async function releasedFeed({ when = 'upcoming', kind = '', offset = 0, words = [] } = {}) {
  const now = new Date().toISOString();
  let query = releasedFilter(database().from(TABLES.events).select(CARD_COLUMNS), now, searchGroups(words));
  if (kind) {
    query = query.eq('kind', kind);
  }
  if (when === 'tba') {
    // A table check makes starts_at required unless dates_hidden is set, so
    // this one filter covers every event without announced dates. (One .or()
    // per query: releasedFilter already uses it.)
    query = query.eq('dates_hidden', true).order('created_at', { ascending: false });
  } else {
    query = query.eq('dates_hidden', false);
    if (when === 'past') {
      query = query.lt('last_at', now).order('last_at', { ascending: false });
    } else {
      query = query.gte('last_at', now).order('starts_at', { ascending: true });
    }
  }
  const { data, error } = await query.range(offset, offset + FEED_PAGE - 1);
  if (error) {
    throw error;
  }
  if (data === null || data === undefined) {
    return [];
  }
  return data;
}

export async function releasedEventBySlug(slug) {
  if (!isSlug(slug)) {
    return null;
  }
  const query = releasedFilter(database().from(TABLES.events).select(DETAIL_COLUMNS).eq('slug', slug));
  const { data, error } = await query.maybeSingle();
  if (error) {
    throw error;
  }
  return data;
}

// For editors: any event, released or not.
export async function anyEventBySlug(slug, columns = MANAGE_COLUMNS) {
  if (!isSlug(slug)) {
    return null;
  }
  const { data, error } = await database().from(TABLES.events).select(columns).eq('slug', slug).maybeSingle();
  if (error) {
    throw error;
  }
  return data;
}

// Adds to an event row how many people are coming for each of its meals
// (row.meal_taken: { lunch: 3 }) and how many are lepak (row.lepak_taken,
// migrations/017), for the places left the event page shows. Nothing is
// asked for an event with no meals, or that takes no lepak RSVPs.
export async function withMealCounts(row) {
  if (!row) {
    return row;
  }
  await withTierCounts(row);
  row.meal_taken = {};
  row.lepak_taken = 0;
  if (lepakOffered(row)) {
    const { count, error } = await database()
      .from(TABLES.attendees)
      .select('user_id', { count: 'exact', head: true })
      .eq('event_id', row.id)
      .eq('lepak', true);
    if (error) {
      throw error;
    }
    if (Number.isInteger(count)) {
      row.lepak_taken = count;
    }
  }
  if (storedMeals(row).length === 0) {
    return row;
  }
  const { data, error } = await database().rpc('gftvevents_meal_counts', { p_event_id: row.id });
  if (error) {
    throw error;
  }
  let counts = [];
  if (Array.isArray(data)) {
    counts = data;
  }
  for (const count of counts) {
    row.meal_taken[count.meal] = Number(count.taken);
  }
  return row;
}

// Adds to an event row how many people hold each of its ticket tiers
// (row.tier_taken: { "t-abc123": 4 }, migrations/025), for the places left
// in a tier with a limit. Nothing is asked for an event whose tiers have no
// limits.
export async function withTierCounts(row) {
  if (!row) {
    return row;
  }
  row.tier_taken = {};
  if (!sellsTiers(row) || !tiersLimited(row)) {
    return row;
  }
  const { data, error } = await database().rpc('gftvevents_tier_counts', { p_event_id: row.id });
  if (error) {
    throw error;
  }
  let counts = [];
  if (Array.isArray(data)) {
    counts = data;
  }
  for (const count of counts) {
    row.tier_taken[count.tier] = Number(count.taken);
  }
  return row;
}

// The attendee columns that say where someone's payment stands
// (migrations/016), read by attendance and the attendee list.
export const PAYMENT_COLUMNS =
  'payment_method, payment_status, payment_tier, payment_items, payment_amount, payment_currency, payment_reference, payment_proof_path, payment_submitted_at, paid_at, payment_credit, payment_miles, payment_miles_offset, payment_miles_earn_rate';

// Whether someone is going, the meals they are coming for (empty for the
// whole event, migrations/007), whether they signed up to volunteer
// (migrations/012), their RSVP ID for this event (migrations/013) and their
// payment (migrations/016, the stored row's payment columns, or null when
// not going) and the contact details they gave (migrations/021, as stored:
// { field id: value }) and their registration answers (migrations/024, as
// stored): { going, meals, volunteer, rsvpNumber, payment, lepak, contact,
// registration }. payment is the whole row, so it carries registration too.
export async function attendance(eventId, userId) {
  const { data, error } = await database()
    .from(TABLES.attendees)
    .select(`meals, volunteer, fursuiter, rsvp_number, lepak, contact, registration, checked_in_at, ${PAYMENT_COLUMNS}`)
    .eq('event_id', eventId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    throw error;
  }
  if (!data) {
    return { going: false, meals: [], volunteer: false, fursuiter: false, rsvpNumber: null, payment: null, lepak: false, contact: {}, registration: {}, checkedInAt: null };
  }
  let meals = [];
  if (Array.isArray(data.meals)) {
    meals = data.meals;
  }
  let rsvpNumber = null;
  if (Number.isInteger(data.rsvp_number)) {
    rsvpNumber = data.rsvp_number;
  }
  let contact = {};
  if (data.contact && typeof data.contact === 'object') {
    contact = data.contact;
  }
  let registration = {};
  if (data.registration && typeof data.registration === 'object' && !Array.isArray(data.registration)) {
    registration = data.registration;
  }
  let checkedInAt = null;
  if (data.checked_in_at) {
    checkedInAt = data.checked_in_at;
  }
  return { going: true, meals, volunteer: data.volunteer === true, fursuiter: data.fursuiter === true, rsvpNumber, payment: data, lepak: data.lepak === true, contact, registration, checkedInAt };
}

// Whether an event asks the people going for contact details.
export function eventAsksContact(row) {
  return storedContactFields(row).length > 0;
}

// What to fill an event's contact form in with for someone not yet going
// (migrations/021): the latest phone number, Telegram and Discord
// usernames they gave any event, and their linked Telegram account's
// username when they gave none. { field id: value }, ready-made fields only.
export async function contactSuggestion(userId) {
  const suggestion = {};
  const { data, error } = await database()
    .from(TABLES.attendees)
    .select('contact, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) {
    throw error;
  }
  let rows = [];
  if (Array.isArray(data)) {
    rows = data;
  }
  for (const row of rows) {
    if (!row.contact || typeof row.contact !== 'object') {
      continue;
    }
    for (const id of CONTACT_PRESETS) {
      if (suggestion[id] === undefined && typeof row.contact[id] === 'string' && row.contact[id] !== '') {
        suggestion[id] = row.contact[id];
      }
    }
  }
  if (suggestion.telegram === undefined) {
    const { data: link, error: linkError } = await database()
      .from(TABLES.telegram)
      .select('telegram_username')
      .eq('user_id', userId)
      .maybeSingle();
    if (linkError) {
      throw linkError;
    }
    if (link && typeof link.telegram_username === 'string' && link.telegram_username !== '') {
      suggestion.telegram = link.telegram_username.replace(/^@/, '');
    }
  }
  return suggestion;
}

// Adds to an event row the earlier convention whose volunteers get its
// volunteer benefit (row.volunteer_source: { id, slug, title, status,
// publish_at }, or null), for the event page to name. Nothing is asked
// while the benefit is not in effect.
export async function withVolunteerSource(row) {
  if (!row) {
    return row;
  }
  row.volunteer_source = null;
  if (!volunteerDiscountActive(row)) {
    return row;
  }
  const { data, error } = await database()
    .from(TABLES.events)
    .select('id, slug, title, status, publish_at')
    .eq('id', row.volunteer_discount_from)
    .maybeSingle();
  if (error) {
    throw error;
  }
  if (data !== null && data !== undefined) {
    row.volunteer_source = data;
  }
  return row;
}

// The confirmed volunteers (migrations/012) among userIds at one event, as
// a Set of their ids. eventId null or no one asked about: an empty Set.
// The event's volunteers are read whole and matched here, since there are
// far fewer of them than attendees, and a filter naming every attendee
// would make a very long request.
export async function confirmedVolunteers(eventId, userIds) {
  if (!eventId || userIds.length === 0) {
    return new Set();
  }
  const { data, error } = await database()
    .from(TABLES.volunteers)
    .select('user_id')
    .eq('event_id', eventId)
    .limit(5000);
  if (error) {
    throw error;
  }
  let rows = [];
  if (Array.isArray(data)) {
    rows = data;
  }
  const wanted = new Set(userIds);
  return new Set(rows.map((each) => each.user_id).filter((id) => wanted.has(id)));
}

// One person's volunteering as it touches this event: whether an editor
// confirmed they volunteered at it, and whether they volunteered at the
// earlier convention its benefit is for (so they get it):
// { volunteered, discount }. row: the event, after withVolunteerSource.
export async function volunteerStanding(row, userId) {
  const ids = [row.id];
  if (row.volunteer_source) {
    ids.push(row.volunteer_source.id);
  }
  const { data, error } = await database()
    .from(TABLES.volunteers)
    .select('event_id')
    .eq('user_id', userId)
    .in('event_id', ids);
  if (error) {
    throw error;
  }
  let rows = [];
  if (Array.isArray(data)) {
    rows = data;
  }
  const at = new Set(rows.map((each) => each.event_id));
  let discount = false;
  if (row.volunteer_source && at.has(row.volunteer_source.id)) {
    discount = true;
  }
  return { volunteered: at.has(row.id), discount };
}
