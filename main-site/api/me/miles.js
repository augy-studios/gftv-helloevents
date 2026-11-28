// GET /api/me/miles -> { balance, mileSgd, history: [{ kind, amount, event, at }] }
//
// The signed-in person's HelloMiles (migrations/030, api/_lib/miles.js):
// anything they have earned and not been given yet is added first (2FA
// methods and ID checks from before HelloMiles, tickets already marked
// Paid), then the balance and every row, newest first. kind: totp, passkey,
// telegram, email, id_check, spend, checkin or redeem. event: { title,
// slug } for the rows about one, or null (and for an event since deleted).
// HelloMiles never expire. mileSgd: what one is worth, in SGD.

import { route, guard, ok } from '../_lib/http.js';
import { database, TABLES } from '../_lib/supabase.js';
import { requireUser } from '../_lib/session.js';
import { syncMiles, milesRows, balanceOf, sourceKind, sourceEvent, MILES_PER_SGD } from '../_lib/miles.js';

const HISTORY_LIMIT = 200;

async function eventNames(ids) {
  if (ids.length === 0) {
    return new Map();
  }
  const { data, error } = await database().from(TABLES.events).select('id, title, slug').in('id', ids);
  if (error) {
    throw error;
  }
  if (!Array.isArray(data)) {
    return new Map();
  }
  return new Map(data.map((row) => [row.id, { title: row.title, slug: row.slug }]));
}

export default route('me/miles', async (request, response) => {
  if (guard(request, response, ['GET'])) {
    return;
  }
  const session = await requireUser(request, response);
  if (!session) {
    return;
  }
  await syncMiles(session.user.id);
  const rows = await milesRows(session.user.id);
  const shown = rows.slice(0, HISTORY_LIMIT);
  const ids = [...new Set(shown.map((row) => sourceEvent(row.source)).filter(Boolean))];
  const names = await eventNames(ids);
  ok(response, {
    balance: balanceOf(rows),
    mileSgd: 1 / MILES_PER_SGD,
    history: shown.map((row) => {
      let event = null;
      const id = sourceEvent(row.source);
      if (id && names.has(id)) {
        event = names.get(id);
      }
      return { kind: sourceKind(row.source), amount: Number(row.amount), event, at: row.created_at };
    }),
  });
});
