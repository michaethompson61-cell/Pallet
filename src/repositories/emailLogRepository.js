import { db } from '../database/index.js';

export function record({ kind, trigger, orderNumber = null, to, from = null, status, messageId = null, error = null }) {
  const result = db
    .prepare(`
      INSERT INTO order_emails (kind, trigger_name, order_number, to_address, from_address, status, message_id, error)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(kind, trigger, orderNumber, to, from, status, messageId, error ? String(error).slice(0, 1000) : null);
  return Number(result.lastInsertRowid);
}

function where({ status, kind, orderNumber }) {
  const clauses = [];
  const params = [];

  if (status) { clauses.push('status = ?'); params.push(status); }
  if (kind) { clauses.push('kind = ?'); params.push(kind); }
  if (orderNumber) { clauses.push('order_number = ?'); params.push(orderNumber); }

  return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

export function list(filters, { limit, offset }) {
  const { sql, params } = where(filters);
  return db.prepare(`SELECT * FROM order_emails ${sql} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);
}

export function count(filters) {
  const { sql, params } = where(filters);
  return db.prepare(`SELECT COUNT(*) AS n FROM order_emails ${sql}`).get(...params).n;
}

export function forOrder(orderNumber) {
  return db.prepare('SELECT * FROM order_emails WHERE order_number = ? ORDER BY id DESC').all(orderNumber);
}

export function lastSent() {
  return db.prepare("SELECT * FROM order_emails WHERE status = 'sent' ORDER BY id DESC LIMIT 1").get() ?? null;
}

export function totals() {
  return db
    .prepare("SELECT COALESCE(SUM(status = 'sent'), 0) AS sent, COALESCE(SUM(status = 'failed'), 0) AS failed, COALESCE(SUM(status = 'skipped'), 0) AS skipped FROM order_emails")
    .get();
}

// Orders that still have no successfully sent email. Used by the dashboard and by the automatic retry.
// `days` limits how far back to look; `maxFailures` stops retrying an order that keeps failing.
export function ordersWithoutSentEmail({ days = 14, maxFailures = 8, minAgeMinutes = 0 } = {}) {
  return db
    .prepare(`
      SELECT o.order_number,
             (SELECT COUNT(*) FROM order_emails e WHERE e.order_number = o.order_number AND e.kind = 'order' AND e.status = 'failed') AS failures,
             (SELECT MAX(e.created_at) FROM order_emails e WHERE e.order_number = o.order_number AND e.kind = 'order') AS last_attempt
        FROM orders o
       WHERE o.created_at >= datetime('now', ?)
         AND o.created_at <= datetime('now', ?)
         AND NOT EXISTS (SELECT 1 FROM order_emails e WHERE e.order_number = o.order_number AND e.kind = 'order' AND e.status = 'sent')
         AND (SELECT COUNT(*) FROM order_emails e WHERE e.order_number = o.order_number AND e.kind = 'order' AND e.status = 'failed') < ?
       ORDER BY o.id
    `)
    .all(`-${Number(days)} days`, `-${Number(minAgeMinutes)} minutes`, maxFailures);
}
