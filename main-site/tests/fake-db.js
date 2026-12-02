// An in-memory stand-in for the supabase-js client, covering the query
// builder calls the API makes, with the schema's unique constraints, foreign
// key cascades, the generated last_at column and the RPC functions from
// migrations/001 and 002 (accounts; Storage for cover pictures). Adapted from gftv-linktree's tests/fake-db.js. Enough to
// drive the routes end to end in tests; not a general PostgREST.

import { randomUUID } from 'node:crypto';

const now = () => new Date().toISOString();

const DEFAULTS = {
  gftvevents_accounts: () => ({
    staff_user_id: null, username: null, display_name: null, email: null, password_hash: null, terms_accepted_at: null,
    email_verified_at: null, password_changed_at: null, status: 'active', notify_updates: true, notify_reminders: true, reminder_hours: [24],
    notify_new_events: false, notify_telegram: false, updated_at: now(), last_sign_in_at: null, country: null,
    legal_name: null, date_of_birth: null, emergency_name: null, emergency_phone: null,
    id_verified_providers: [], id_verified_at: null, helloid_pending: false, locale: null,
  }),
  gftvhello_users: () => ({ is_admin: false, is_editor: false, is_approved: false, totp_secret: null, avatar_url: null }),
  gftvevents_sessions: () => ({ last_seen_at: now(), ip_hash: null }),
  gftvevents_auth_challenges: () => ({ attempts: 0, pending_totp_secret: null, telegram_code_hash: null, telegram_code_expires_at: null, pending_telegram_chat_id: null, pending_telegram_username: null, email_code_hash: null, email_code_expires_at: null, email_link_hash: null, email_browser_hash: null, email_verified_at: null }),
  gftvevents_passkeys: () => ({ counter: 0, transports: null, label: null, last_used_at: null }),
  gftvevents_backup_codes: () => ({ used: false, used_at: null }),
  gftvevents_telegram_link_tokens: () => ({ used_at: null, challenge_id: null }),
  gftvevents_events: () => ({
    kind: 'furmeet', summary: null, description: null, status: 'draft', publish_at: null, starts_at: null, ends_at: null,
    timezone: 'Asia/Singapore', dates_hidden: false, is_online: false, online_url: null, venue_name: null, venue_address: null,
    address_attendees_only: false, city: null, country: null, cover_image_url: null, external_url: null, organiser_name: null,
    price_type: 'free', price_min: null, price_max: null, currency: null, price_note: null, price_hidden: false,
    capacity: null, rsvp_open: true, staff_notes: null, created_by: null, updated_by: null, updated_at: now(),
    description_zh: null, start_time_tbc: false, end_time_tbc: false, locations: [],
    cover_image_url: null, cover_image_path: null, announced_at: null,
    notice_base: null, notice_due_at: null, organiser_chat_ids: [], admin_told_at: null, admin_notice_due_at: null, meal_options: [], tiers_enabled: false, ticket_tiers: [],
    volunteers_wanted: false, fursuiters_asked: false, volunteer_discount_enabled: false, volunteer_discount_from: null, volunteer_discount_type: 'percent', volunteer_discount_value: null,
    timetable_view: 'timeline', timetable_rooms: [], timetable_items: [],
    external_url_label: 'tickets_website', external_url_custom_label: null, cross_border: false,
    payment_methods: [], payment_link: null, payment_qr_path: null, payment_instructions: null,
    lepak_enabled: false, lepak_limit: null, lepak_label: null, contact_fields: [], contact_rule: 'any',
    registration_enabled: false, registration_fields: null,
    cover_source_image_id: null, cover_crop: null,
    id_check_providers: [], id_check_door: false, self_checkin_on: false,
    entry_qr_mode: 'off', entry_qr_audience: 'all', entry_qr_show: 'always', entry_qr_hours: null,
    miles_offset_on: false, miles_offset_max: 10, miles_checkin: 100, miles_earn_rate: 5, miles_redeem_rate: 100,
    self_checkin_methods: ['qr'], checkin_lat: null, checkin_lng: null, checkin_radius: 100,
  }),
  gftvevents_attendees: () => ({
    meals: [], reminders_sent: [], volunteer: false, fursuiter: false, lepak: false, contact: {}, registration: {}, payment_credit: null,
    payment_method: null, payment_status: 'none', payment_tier: null, payment_items: null, payment_amount: null, payment_currency: null,
    payment_reference: null, payment_proof_path: null, payment_submitted_at: null, paid_at: null, paid_by: null, organisers_told_at: null,
    checked_in_at: null, checked_in_by: null, checked_in_how: null, id_door_checked_at: null, id_door_checked_by: null,
    payment_miles: null, payment_miles_offset: null, payment_miles_earn_rate: null,
  }),
  gftvevents_volunteers: () => ({ confirmed_by: null }),
  gftvevents_event_editors: () => ({ added_by: null, created_at: now() }),
  gftvevents_event_images: () => ({ created_by: null, created_at: now() }),
  gftvevents_sticker_packs: () => ({ created_at: now() }),
  gftvevents_stickers: () => ({ still_path: null, still_from_frame: false, emoji: null, position: 0, created_at: now() }),
  gftvevents_audit_logs: () => ({ details: {}, actor_id: null, event_id: null, ip_hash: null }),
  gftvevents_password_resets: () => ({ used_at: null, created_by: null }),
  gftvevents_helloid_checks: () => ({ status: 'pending', decided_auto: false, reviewed_by: null, id_photo_path: null, selfie_path: null, findings: {}, verified_name: null, verified_birth: null, identity_hash: null, face_template: null, device_hash: null, decline_reason: null, failure: null, submitted_at: now(), decided_at: null }),
  gftvevents_entry_codes: () => ({ position: 0, assigned_to: null, created_at: now() }),
  gftvevents_id_checks: () => ({ status: 'started', verified_name: null, verified_birth: null, identity_hash: null, failure: null, created_at: now(), updated_at: now(), decided_at: null }),
};

// Generated columns, recomputed on every write.
const COMPUTED = {
  gftvevents_events: (r) => { r.last_at = r.ends_at ?? r.starts_at ?? null; },
};

// A primary key other than id, as one column or several.
const PRIMARY = {
  gftvevents_rate_limits: 'bucket',
  gftvevents_totp_secrets: 'user_id',
  gftvevents_telegram_links: 'user_id',
  gftvevents_email_factors: 'user_id',
  gftvevents_attendees: ['event_id', 'user_id'],
  gftvevents_volunteers: ['event_id', 'user_id'],
  gftvevents_rsvp_counters: 'event_id',
  gftvevents_event_editors: ['event_id', 'account_id'],
  // migrations/030: one row per account per thing that earned or spent HelloMiles.
  gftvevents_miles: ['account_id', 'source'],
  gftvevents_fx_rates: 'base',
};
const UNIQUE = {
  gftvevents_accounts: ['username', 'email', 'staff_user_id'],
  gftvhello_users: ['username', 'email'],
  gftvevents_sessions: ['token_hash'],
  gftvevents_auth_challenges: ['token_hash'],
  gftvevents_passkeys: ['credential_id'],
  gftvevents_telegram_link_tokens: ['token_hash'],
  gftvevents_events: ['slug'],
  gftvevents_event_images: ['path'],
  gftvevents_stickers: ['path'],
  gftvevents_password_resets: ['code_hash'],
  gftvevents_name_filters: ['term'],
};

// Since migrations/002 every account reference points at gftvevents_accounts.
const toAccount = (column, onDelete = 'cascade') => ({ column, parent: 'gftvevents_accounts', onDelete });
// child table -> [{ column, parent, onDelete }]
const FKS = {
  gftvevents_accounts: [{ column: 'staff_user_id', parent: 'gftvhello_users', onDelete: 'cascade' }],
  gftvevents_sessions: [toAccount('user_id')],
  gftvevents_auth_challenges: [toAccount('user_id')],
  gftvevents_webauthn_challenges: [toAccount('user_id')],
  gftvevents_passkeys: [toAccount('user_id')],
  gftvevents_totp_secrets: [toAccount('user_id')],
  gftvevents_email_factors: [toAccount('user_id')],
  gftvevents_backup_codes: [toAccount('user_id')],
  gftvevents_telegram_links: [toAccount('user_id')],
  gftvevents_telegram_link_tokens: [toAccount('user_id'), { column: 'challenge_id', parent: 'gftvevents_auth_challenges', onDelete: 'cascade' }],
  // migrations/016: paid_by, the editor who confirmed a payment.
  gftvevents_attendees: [{ column: 'event_id', parent: 'gftvevents_events', onDelete: 'cascade' }, toAccount('user_id'), toAccount('paid_by', 'set null'), toAccount('checked_in_by', 'set null'), toAccount('id_door_checked_by', 'set null')],
  // migrations/012: confirmed volunteers, and the convention a volunteer
  // benefit is for.
  gftvevents_volunteers: [{ column: 'event_id', parent: 'gftvevents_events', onDelete: 'cascade' }, toAccount('user_id'), toAccount('confirmed_by', 'set null')],
  gftvevents_events: [
    { column: 'volunteer_discount_from', parent: 'gftvevents_events', onDelete: 'set null' },
    // migrations/019: the gallery picture the cover was cut from.
    { column: 'cover_source_image_id', parent: 'gftvevents_event_images', onDelete: 'set null' },
  ],
  // migrations/019: each event's gallery pictures.
  gftvevents_event_images: [{ column: 'event_id', parent: 'gftvevents_events', onDelete: 'cascade' }, toAccount('created_by', 'set null')],
  // migrations/020: sticker packs on an account, and their stickers.
  gftvevents_sticker_packs: [toAccount('account_id')],
  gftvevents_stickers: [{ column: 'pack_id', parent: 'gftvevents_sticker_packs', onDelete: 'cascade' }, toAccount('account_id')],
  // migrations/018: editors of one event.
  gftvevents_event_editors: [{ column: 'event_id', parent: 'gftvevents_events', onDelete: 'cascade' }, toAccount('account_id'), toAccount('added_by', 'set null')],
  // migrations/013: the last RSVP ID handed out for each event.
  gftvevents_rsvp_counters: [{ column: 'event_id', parent: 'gftvevents_events', onDelete: 'cascade' }],
  // migrations/009: a view of the attendees coming to the whole event.
  gftvevents_full_attendees: [{ column: 'event_id', parent: 'gftvevents_events', onDelete: 'cascade' }],
  gftvevents_audit_logs: [toAccount('actor_id', 'set null'), { column: 'event_id', parent: 'gftvevents_events', onDelete: 'set null' }],
  gftvhello_backup_codes: [{ column: 'user_id', parent: 'gftvhello_users', onDelete: 'cascade' }],
  // migrations/003
  gftvevents_password_resets: [toAccount('account_id'), toAccount('created_by', 'set null')],
  // migrations/030: the HelloMiles ledger.
  gftvevents_miles: [toAccount('account_id'), { column: 'event_id', parent: 'gftvevents_events', onDelete: 'set null' }],
  // migrations/027
  gftvevents_id_checks: [toAccount('account_id')],
  gftvevents_helloid_checks: [toAccount('account_id'), toAccount('reviewed_by', 'set null')],
  gftvevents_entry_codes: [{ column: 'event_id', parent: 'gftvevents_events', onDelete: 'cascade' }, toAccount('assigned_to', 'set null')],
  gftvevents_name_filters: [toAccount('created_by', 'set null')],
};


function splitTop(s) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function likeToRegex(pattern, flags) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.');
  return new RegExp(`^${escaped}$`, flags);
}

// withoutLocale: the database as it is before migrations/029, with no
// gftvevents_accounts.locale: reading it fails as Postgres does (42703),
// writing it as PostgREST does (PGRST204).
export function createFakeDb({ withoutLocale = false } = {}) {
  const tables = {};
  // Views (migrations/009), read-only, worked out from their table.
  const VIEWS = {
    gftvevents_full_attendees: () => (tables.gftvevents_attendees ?? []).filter((r) => !(r.meals ?? []).length && !r.lepak),
  };
  const table = (name) => (VIEWS[name] ? VIEWS[name]() : (tables[name] ??= []));

  function project(name, row, select) {
    if (!select || select.trim() === '*') return { ...row };
    const out = {};
    for (const part of splitTop(select.replace(/\s+/g, ' '))) {
      // target!hint names the foreign key column when two lead to the same
      // table (PostgREST refuses to guess: attendees -> accounts by user_id
      // and by paid_by, migrations/016).
      const embed = part.match(/^(?:(\w+):)?(\w+)(?:!(\w+))?\s*\((.*)\)$/);
      if (embed) {
        const [, alias, target, hint, inner] = embed;
        const key = alias || target;
        const ups = (FKS[name] || []).filter((fk) => fk.parent === target && (!hint || fk.column === hint));
        if (ups.length > 1) throw new Error(`fake embed: more than one relationship from ${name} to ${target}; add a !hint`);
        const up = ups[0];
        if (up) {
          const parent = table(target).find((r) => r.id === row[up.column]);
          out[key] = parent ? project(target, parent, inner) : null;
        } else {
          const down = (FKS[target] || []).find((fk) => fk.parent === name);
          const children = down ? table(target).filter((r) => r[down.column] === row.id) : [];
          out[key] = inner.trim() === 'count' ? [{ count: children.length }] : children.map((c) => project(target, c, inner));
        }
      } else {
        out[part] = row[part] === undefined ? null : row[part];
      }
    }
    return out;
  }

  function cascade(name, removed) {
    for (const [child, fks] of Object.entries(FKS)) {
      for (const fk of fks) {
        if (fk.parent !== name) continue;
        const ids = new Set(removed.map((r) => r.id));
        if (fk.onDelete === 'cascade') {
          const gone = table(child).filter((r) => ids.has(r[fk.column]));
          tables[child] = table(child).filter((r) => !ids.has(r[fk.column]));
          cascade(child, gone);
        } else {
          for (const r of table(child)) if (ids.has(r[fk.column])) r[fk.column] = null;
        }
      }
    }
  }

  function violates(name, row, ignore) {
    // A primary key of several columns (one id column is always unique).
    const pk = PRIMARY[name];
    if (Array.isArray(pk) && table(name).some((r) => r !== ignore && pk.every((c) => r[c] === row[c]))) return true;
    for (const col of UNIQUE[name] || []) {
      if (row[col] === undefined || row[col] === null) continue;
      if (table(name).some((r) => r !== ignore && r[col] === row[col])) return true;
    }
    return false;
  }

  class Query {
    constructor(name) {
      this.name = name;
      this.filters = [];
      this.op = 'select';
      this.columns = '*';
      this.wantRows = true;
    }
    select(columns = '*', opts = {}) {
      if (this.op === 'select') {
        this.columns = columns;
        this.countMode = opts.count;
        this.head = opts.head;
      } else {
        this.returning = columns;
      }
      return this;
    }
    insert(values) { this.op = 'insert'; this.values = values; return this; }
    upsert(values) { this.op = 'upsert'; this.values = values; return this; }
    update(fields) { this.op = 'update'; this.fields = fields; return this; }
    delete(opts = {}) { this.op = 'delete'; this.countMode = opts.count; return this; }
    eq(c, v) { this.filters.push((r) => r[c] === v); return this; }
    neq(c, v) { this.filters.push((r) => r[c] !== v); return this; }
    lt(c, v) { this.filters.push((r) => r[c] !== null && r[c] !== undefined && r[c] < v); return this; }
    lte(c, v) { this.filters.push((r) => r[c] !== null && r[c] !== undefined && r[c] <= v); return this; }
    gt(c, v) { this.filters.push((r) => r[c] !== null && r[c] > v); return this; }
    gte(c, v) { this.filters.push((r) => r[c] !== null && r[c] >= v); return this; }
    is(c, v) { this.filters.push((r) => (v === null ? r[c] === null || r[c] === undefined : r[c] === v)); return this; }
    not(c, op, v) {
      if (op !== 'is' || v !== null) throw new Error(`fake not(${op}) unsupported`);
      this.filters.push((r) => r[c] !== null && r[c] !== undefined);
      return this;
    }
    in(c, values) { this.filters.push((r) => values.includes(r[c])); return this; }
    like(c, p) { const re = likeToRegex(p, ''); this.filters.push((r) => re.test(String(r[c] ?? ''))); return this; }
    ilike(c, p) { const re = likeToRegex(p, 'i'); this.filters.push((r) => re.test(String(r[c] ?? ''))); return this; }
    // A PostgREST logical tree: col.op.value clauses, and and(...) / or(...)
    // groups of them, nested as deep as given (event-rules.js releasedFilter).
    or(expr) {
      const clause = (part) => {
        const group = part.match(/^(and|or)\((.*)\)$/);
        if (group) {
          const inner = splitTop(group[2]).map(clause);
          if (group[1] === 'and') return (r) => inner.every((f) => f(r));
          return (r) => inner.some((f) => f(r));
        }
        const m = part.match(/^(\w+)\.(ilike|eq|is|lte|gte|lt|gt)\.(?:"(.*)"|(.*))$/);
        if (!m) throw new Error(`fake or() cannot parse ${part}`);
        const [, col, op] = m;
        const value = m[3] ?? m[4];
        if (op === 'is') return (r) => (value === 'null' ? r[col] === null || r[col] === undefined : String(r[col]) === value);
        if (op === 'ilike') { const re = likeToRegex(value, 'i'); return (r) => re.test(String(r[col] ?? '')); }
        const cmp = { lte: (a, b) => a <= b, gte: (a, b) => a >= b, lt: (a, b) => a < b, gt: (a, b) => a > b, eq: (a, b) => String(a) === b }[op];
        return (r) => r[col] !== null && r[col] !== undefined && cmp(r[col], value);
      };
      const clauses = splitTop(expr).map(clause);
      this.filters.push((r) => clauses.some((f) => f(r)));
      return this;
    }
    order(c, { ascending = true } = {}) { this.sort = { c, ascending }; return this; }
    range(from, to) { this.window = [from, to]; return this; }
    limit(n) { this.window = [0, n - 1]; return this; }
    maybeSingle() { this.single_ = 'maybe'; return this; }
    single() { this.single_ = 'one'; return this; }
    then(resolve, reject) {
      try { resolve(this.run()); } catch (e) { reject(e); }
    }
    matches() { return table(this.name).filter((r) => this.filters.every((f) => f(r))); }
    shape(rows, columns) {
      let out = rows.map((r) => project(this.name, r, columns));
      if (this.single_ === 'one') {
        if (out.length !== 1) return { data: null, error: { code: 'PGRST116', message: `expected one row, got ${out.length}` } };
        return { data: out[0], error: null };
      }
      if (this.single_ === 'maybe') {
        if (out.length > 1) return { data: null, error: { code: 'PGRST116', message: 'more than one row' } };
        return { data: out[0] ?? null, error: null };
      }
      return { data: out, error: null };
    }
    run() {
      const name = this.name;
      if (withoutLocale) {
        const read = [this.columns, this.returning].filter((columns) => typeof columns === 'string').join(',');
        if (/\blocale\b/.test(read)) return { data: null, error: { code: '42703', message: 'column gftvevents_accounts.locale does not exist' } };
        const written = [].concat(this.values ?? [], this.fields ?? []);
        if (name === 'gftvevents_accounts' && written.some((values) => 'locale' in values)) {
          return { data: null, error: { code: 'PGRST204', message: "Could not find the 'locale' column of 'gftvevents_accounts' in the schema cache" } };
        }
      }
      if (this.op === 'select') {
        let rows = this.matches();
        if (this.sort) {
          const { c, ascending } = this.sort;
          rows = [...rows].sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (ascending ? 1 : -1));
        }
        const count = rows.length;
        if (this.window) rows = rows.slice(this.window[0], this.window[1] + 1);
        if (this.head) return { data: null, error: null, count };
        return { ...this.shape(rows, this.columns), count: this.countMode ? count : null };
      }
      if (this.op === 'insert' || this.op === 'upsert') {
        const list = Array.isArray(this.values) ? this.values : [this.values];
        const made = [];
        for (const values of list) {
          const pk = PRIMARY[name] || 'id';
          if (this.op === 'upsert') {
            const existing = table(name).find((r) => [].concat(pk).every((c) => r[c] === values[c]));
            if (existing) { Object.assign(existing, values); COMPUTED[name]?.(existing); made.push(existing); continue; }
          }
          const row = { ...(DEFAULTS[name]?.() ?? {}), created_at: now(), ...values };
          if (pk === 'id' && !row.id) row.id = randomUUID();
          COMPUTED[name]?.(row);
          for (const fk of FKS[name] || []) {
            if (row[fk.column] && !table(fk.parent).some((p) => p.id === row[fk.column])) {
              return { data: null, error: { code: '23503', message: `fk ${fk.column}` } };
            }
          }
          if (violates(name, row)) return { data: null, error: { code: '23505', message: 'duplicate key' } };
          if (name === 'gftvevents_events' && !row.dates_hidden && !row.starts_at) return { data: null, error: { code: '23514', message: 'check' } };
          table(name).push(row);
          made.push(row);
        }
        if (this.returning === undefined) return { data: null, error: null };
        return this.shape(made, this.returning);
      }
      if (this.op === 'update') {
        const rows = this.matches();
        for (const r of rows) {
          const next = { ...r, ...this.fields };
          if (violates(name, next, r)) return { data: null, error: { code: '23505', message: 'duplicate key' } };
          Object.assign(r, this.fields);
          if ('updated_at' in r) r.updated_at = now();
          COMPUTED[name]?.(r);
        }
        if (this.returning === undefined) return { data: null, error: null };
        return this.shape(rows, this.returning);
      }
      if (this.op === 'delete') {
        const rows = this.matches();
        tables[name] = table(name).filter((r) => !rows.includes(r));
        cascade(name, rows);
        if (this.returning === undefined) return { data: null, error: null, count: this.countMode ? rows.length : null };
        return this.shape(rows, this.returning);
      }
      throw new Error(`fake op ${this.op}`);
    }
  }

  // migrations/025: how many people hold a tier (leaving out one account),
  // and whether a basket takes a tier, not already held, with no places left.
  const holds = (row, tier) => {
    const items = Array.isArray(row.payment_items) ? row.payment_items : [];
    if (items.length) return items.some((item) => item && item.id === tier.id);
    return row.payment_tier === tier.name;
  };
  function tierHolders(eventId, tier, except) {
    return table('gftvevents_attendees').filter((r) => r.event_id === eventId && !(r.meals ?? []).length && !r.lepak && r.user_id !== except && holds(r, tier)).length;
  }
  function tiersFull(e, userId, items) {
    if (!Array.isArray(items)) return false;
    const mine = table('gftvevents_attendees').find((r) => r.event_id === e.id && r.user_id === userId && !(r.meals ?? []).length && !r.lepak);
    return (e.ticket_tiers ?? []).some((tier) => {
      if (typeof tier.limit !== 'number' || typeof tier.id !== 'string') return false;
      if (!items.some((item) => item && item.id === tier.id)) return false;
      if (mine && Array.isArray(mine.payment_items) && mine.payment_items.some((item) => item && item.id === tier.id)) return false;
      return tierHolders(e.id, tier, userId) >= tier.limit;
    });
  }

  const rpcs = {
    // migrations/030: spends HelloMiles on one event's ticket, once.
    gftvevents_miles_redeem({ p_account_id, p_event_id, p_miles }) {
      if (!Number.isInteger(p_miles) || p_miles <= 0) return 'not_enough';
      if (!table('gftvevents_accounts').some((r) => r.id === p_account_id)) return 'not_enough';
      const ledger = table('gftvevents_miles');
      const source = `redeem:${p_event_id}`;
      if (ledger.some((r) => r.account_id === p_account_id && r.source === source)) return 'already';
      const balance = ledger.filter((r) => r.account_id === p_account_id).reduce((sum, r) => sum + r.amount, 0);
      if (balance < p_miles) return 'not_enough';
      ledger.push({ account_id: p_account_id, source, amount: -p_miles, event_id: p_event_id, basis: null, created_at: now() });
      return 'ok';
    },
    // The same rules as gftv_email_quota_record in migrations/033: the
    // shared quota row, merged so a write never lowers the day's figure.
    gftv_email_quota_record({ p_day, p_daily_used, p_monthly_used, p_blocked_until, p_monthly_blocked, p_sender }) {
      const rows = table('gftv_email_quota');
      const row = rows.find((r) => r.id === 'resend');
      if (!row) {
        rows.push({ id: 'resend', day: p_day, daily_used: p_daily_used ?? 0, monthly_used: p_monthly_used ?? null, blocked_until: p_blocked_until ?? null, monthly_blocked: p_monthly_blocked ?? false, updated_by: p_sender, updated_at: now() });
        return null;
      }
      if (row.day === p_day) {
        row.daily_used = Math.max(row.daily_used, p_daily_used ?? row.daily_used);
      } else if (row.day < p_day) {
        row.daily_used = p_daily_used ?? 0;
      }
      if (p_day > row.day) row.day = p_day;
      if (p_monthly_used !== null && p_monthly_used !== undefined) row.monthly_used = p_monthly_used;
      if (p_blocked_until) {
        if (!row.blocked_until || new Date(p_blocked_until) > new Date(row.blocked_until)) row.blocked_until = p_blocked_until;
      }
      if (p_monthly_blocked !== null && p_monthly_blocked !== undefined) row.monthly_blocked = p_monthly_blocked;
      row.updated_by = p_sender;
      row.updated_at = now();
      return null;
    },
    gftvevents_rate_hit({ p_bucket, p_window_seconds }) {
      const t = table('gftvevents_rate_limits');
      let row = t.find((r) => r.bucket === p_bucket);
      const windowStart = Date.now() - p_window_seconds * 1000;
      if (!row) {
        row = { bucket: p_bucket, hits: 0, window_start: now() };
        t.push(row);
      }
      if (new Date(row.window_start).getTime() < windowStart) {
        row.hits = 0;
        row.window_start = now();
      }
      row.hits += 1;
      return row.hits;
    },
    // The same rules as the SQL function in migrations/001, 007, 009, 010, 013, 017 and 025.
    gftvevents_rsvp({ p_event_id, p_user_id, p_meals = [], p_lepak = false, p_items = null }) {
      const meals = p_meals ?? [];
      const lepak = p_lepak === true;
      const e = table('gftvevents_events').find((r) => r.id === p_event_id);
      if (!e) return 'not_found';
      if (!['published', 'cancelled'].includes(e.status) || (e.publish_at && e.publish_at > now())) return 'not_found';
      if (e.status === 'cancelled') return 'rsvp_closed';
      const going = table('gftvevents_attendees').filter((r) => r.event_id === p_event_id);
      const mine = going.find((r) => r.user_id === p_user_id);
      const current = mine ? (mine.meals ?? []) : null;
      if (!e.rsvp_open && !mine) return 'rsvp_closed';
      if (e.last_at && e.last_at < now()) return 'event_over';
      if (mine && JSON.stringify(current) === JSON.stringify(meals) && Boolean(mine.lepak) === lepak) return 'already';
      const whole = !meals.length && !lepak;
      const hadSpace = Boolean(mine) && !current.length && !mine.lepak;
      if (!e.rsvp_open && whole && !hadSpace) return 'rsvp_closed';
      const full = going.filter((r) => !(r.meals ?? []).length && !r.lepak);
      if (whole && !hadSpace && e.capacity !== null && full.length >= e.capacity) return 'event_full';
      if (whole && p_items && tiersFull(e, p_user_id, p_items)) return 'tier_full';
      if (lepak && !(mine && mine.lepak)) {
        if (!e.lepak_enabled || e.price_type !== 'paid') return 'lepak_not_offered';
        if (e.lepak_limit !== null && going.filter((r) => r.lepak).length >= e.lepak_limit) return 'lepak_full';
      }
      for (const option of e.meal_options ?? []) {
        if (typeof option.limit !== 'number' || !meals.includes(option.id) || (mine && current.includes(option.id))) continue;
        if (going.filter((r) => (r.meals ?? []).includes(option.id)).length >= option.limit) return 'meal_full';
      }
      if (mine) {
        mine.meals = [...meals];
        mine.lepak = lepak;
        if (whole && p_items) mine.payment_items = structuredClone(p_items);
        return 'changed';
      }
      const counters = table('gftvevents_rsvp_counters');
      let counter = counters.find((r) => r.event_id === p_event_id);
      if (!counter) {
        counter = { event_id: p_event_id, last_number: 0 };
        counters.push(counter);
      }
      counter.last_number += 1;
      table('gftvevents_attendees').push({ ...DEFAULTS.gftvevents_attendees(), event_id: p_event_id, user_id: p_user_id, created_at: now(), meals: [...meals], lepak, rsvp_number: counter.last_number, payment_items: whole && p_items ? structuredClone(p_items) : null });
      return 'ok';
    },
    // migrations/025.
    gftvevents_tier_counts({ p_event_id }) {
      const e = table('gftvevents_events').find((r) => r.id === p_event_id);
      if (!e) return [];
      return (e.ticket_tiers ?? []).filter((tier) => typeof tier.id === 'string').map((tier) => ({ tier: tier.id, taken: tierHolders(p_event_id, tier, null) }));
    },
    gftvevents_take_tiers({ p_event_id, p_user_id, p_items }) {
      const e = table('gftvevents_events').find((r) => r.id === p_event_id);
      if (!e) return 'not_going';
      const mine = table('gftvevents_attendees').find((r) => r.event_id === p_event_id && r.user_id === p_user_id && !(r.meals ?? []).length && !r.lepak);
      if (!mine) return 'not_going';
      if (tiersFull(e, p_user_id, p_items)) return 'tier_full';
      mine.payment_items = structuredClone(p_items);
      return 'ok';
    },
    gftvevents_meal_counts({ p_event_id }) {
      const counts = new Map();
      for (const r of table('gftvevents_attendees').filter((a) => a.event_id === p_event_id)) {
        for (const meal of r.meals ?? []) counts.set(meal, (counts.get(meal) ?? 0) + 1);
      }
      return [...counts].map(([meal, taken]) => ({ meal, taken }));
    },
  };

  // Supabase Storage: upload and remove, kept in a map of "bucket/path".
  const objects = new Map();
  const storage = {
    from: (bucket) => ({
      async upload(path, body, opts = {}) {
        const key = `${bucket}/${path}`;
        if (objects.has(key) && !opts.upsert) return { data: null, error: { message: 'The resource already exists' } };
        objects.set(key, { body, contentType: opts.contentType });
        return { data: { path }, error: null };
      },
      async download(path) {
        const object = objects.get(`${bucket}/${path}`);
        if (!object) return { data: null, error: { message: 'Object not found' } };
        return { data: new Blob([object.body]), error: null };
      },
      async list(prefix, opts = {}) {
        const start = `${bucket}/${prefix}/`;
        const names = [...objects.keys()].filter((key) => key.startsWith(start)).map((key) => key.slice(start.length)).filter((name) => !name.includes('/'));
        const found = names.filter((name) => !opts.search || name.includes(opts.search));
        return { data: found.map((name) => ({ name })), error: null };
      },
      async remove(paths) {
        paths.forEach((p) => objects.delete(`${bucket}/${p}`));
        return { data: paths.map((name) => ({ name })), error: null };
      },
    }),
  };

  return {
    objects,
    storage,
    tables,
    table,
    from: (name) => new Query(name),
    rpc: async (name, args) => {
      if (!rpcs[name]) return { data: null, error: { message: `no rpc ${name}` } };
      return { data: rpcs[name](args), error: null };
    },
  };
}
