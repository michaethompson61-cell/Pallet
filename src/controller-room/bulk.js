import { db } from '../database/index.js';
import * as auditRepository from '../repositories/auditRepository.js';
import * as emailLogRepository from '../repositories/emailLogRepository.js';
import { destroySessionsForUser } from '../repositories/sessionStore.js';
import * as authService from '../services/authService.js';
import * as data from './data.js';
import { cleanQuery, go } from './render.js';
import { audit } from './security.js';
import { removeUnusedUploads } from './uploads.js';
import { ORDER_STATUSES } from './validators.js';

// Deleting many records at once. The page sends either the ticked rows (ids) or "all that match the filter" (scope=all).
const MAX_SELECTED = 500; // ticked rows (a page shows 20, so this is never reached from the page)
const MAX_ALL = 5000; // "all that match" in one action
const MAX_USERS = 200; // each account removal hashes a password, so fewer per action
const CHUNK = 400;

const chunks = (list) => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, index) => list.slice(index * CHUNK, (index + 1) * CHUNK));
const marks = (list) => list.map(() => '?').join(',');

// Filters as sent by the list pages' hidden fields.
function filtersFrom(body) {
  return {
    q: cleanQuery(body.q),
    division: cleanQuery(body.division, 40),
    stock: ['in', 'out'].includes(body.stock) ? body.stock : '',
    status: [...ORDER_STATUSES, 'sent', 'failed', 'skipped'].includes(body.status) ? body.status : '',
    kind: ['order', 'test'].includes(body.kind) ? body.kind : '',
  };
}

const KINDS = {
  pallets: {
    label: 'pallet',
    matching: (filters) => data.listLots(filters, { limit: MAX_ALL, offset: 0 }).rows.map((row) => row.id),
    remove(ids) {
      const urls = [];
      db.transaction(() => {
        for (const part of chunks(ids)) {
          for (const row of db.prepare(`SELECT image_url, gallery_json FROM lots WHERE id IN (${marks(part)})`).all(...part)) urls.push(row.image_url, ...JSON.parse(row.gallery_json));
          db.prepare(`DELETE FROM lots WHERE id IN (${marks(part)})`).run(...part);
        }
      })();
      removeUnusedUploads(urls); // past orders keep their own copy of the lot number, title and price
      return { deleted: ids.length };
    },
  },

  orders: {
    label: 'order',
    matching: (filters) => data.listOrders(filters, { limit: MAX_ALL, offset: 0 }).rows.map((row) => row.id),
    remove(ids, body) {
      let restocked = 0;
      db.transaction(() => {
        for (const part of chunks(ids)) {
          if (body.restock === 'on') {
            for (const order of db.prepare(`SELECT id FROM orders WHERE id IN (${marks(part)}) AND status != 'cancelled'`).all(...part)) restocked += data.restockOrder(order.id);
          }
          db.prepare(`DELETE FROM orders WHERE id IN (${marks(part)})`).run(...part);
        }
      })();
      return { deleted: ids.length, note: restocked ? `${restocked} pallet(s) were put back on sale.` : '' };
    },
  },

  users: {
    label: 'account',
    cap: MAX_USERS,
    matching: (filters) => data.listUsers(filters, { limit: MAX_ALL, offset: 0 }).rows.filter((row) => !data.isDeletedUser(row)).map((row) => row.id),
    async remove(ids) {
      let deleted = 0;
      for (const id of ids) {
        const user = data.getUser(id);
        if (!user || data.isDeletedUser(user)) continue; // already deleted
        await authService.removeAccount(id);
        destroySessionsForUser(id);
        deleted += 1;
      }
      return { deleted };
    },
  },

  subscribers: {
    label: 'subscriber',
    matching: () => data.listSubscribers({ limit: MAX_ALL, offset: 0 }).rows.map((row) => row.id),
    remove(ids) {
      db.transaction(() => chunks(ids).forEach((part) => db.prepare(`DELETE FROM subscribers WHERE id IN (${marks(part)})`).run(...part)))();
      return { deleted: ids.length };
    },
  },

  emails: {
    label: 'email record',
    matching: (filters) => emailLogRepository.list({ status: filters.status, kind: filters.kind }, { limit: MAX_ALL, offset: 0 }).map((row) => row.id),
    remove(ids) {
      let deleted = 0;
      db.transaction(() => {
        for (const part of chunks(ids)) {
          // The newest "sent" record of a recent order is kept: without it the site would think the email was never delivered and send it again.
          deleted += db
            .prepare(`
              DELETE FROM order_emails WHERE id IN (${marks(part)}) AND NOT (
                kind = 'order' AND status = 'sent'
                AND order_number IN (SELECT order_number FROM orders WHERE created_at >= datetime('now', '-14 days'))
                AND id = (SELECT MAX(e.id) FROM order_emails e WHERE e.order_number = order_emails.order_number AND e.kind = 'order' AND e.status = 'sent')
              )
            `)
            .run(...part).changes;
        }
      })();
      const kept = ids.length - deleted;
      return { deleted, note: kept ? `${kept} record(s) of recent delivered orders were kept, because deleting them would make the site send those emails again.` : '' };
    },
  },

  activity: {
    label: 'activity entry',
    matching: () => auditRepository.list({ limit: MAX_ALL, offset: 0 }).map((row) => row.id),
    remove(ids) {
      db.transaction(() => chunks(ids).forEach((part) => db.prepare(`DELETE FROM controller_audit WHERE id IN (${marks(part)})`).run(...part)))();
      return { deleted: ids.length };
    },
  },
};

const PAGES = { pallets: '/pallets', orders: '/orders', users: '/users', subscribers: '/subscribers', emails: '/emails', activity: '/activity' };

export async function removeMany(req, res) {
  const kind = KINDS[req.params.kind];
  const page = PAGES[req.params.kind];

  if (!kind) {
    return go(req, res, 'error', 'That list cannot be deleted in bulk.');
  }

  const all = req.body.scope === 'all';
  const cap = all ? Math.min(MAX_ALL, kind.cap ?? MAX_ALL) : MAX_SELECTED;
  let ids = all
    ? kind.matching(filtersFrom(req.body))
    : [...new Set([].concat(req.body.ids ?? []).map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0))];

  if (ids.length === 0) {
    return go(req, res, 'info', `Nothing was selected, so nothing was deleted.`, page);
  }

  const total = ids.length;
  const trimmed = ids.length > cap;
  ids = ids.slice(0, cap);

  const result = await kind.remove(ids, req.body);
  const word = `${kind.label}${result.deleted === 1 ? '' : 's'}`;
  audit(req, 'bulk-delete', `${result.deleted} ${word}${all ? ' (all that matched the filter)' : ''}`);

  const parts = [`${result.deleted} ${word} deleted.`];
  if (result.note) parts.push(result.note);
  if (trimmed) parts.push(`${total - cap} more matched; to stay safe only ${cap} are deleted at a time. Repeat to delete the rest.`);
  go(req, res, 'success', parts.join(' '), page);
}
