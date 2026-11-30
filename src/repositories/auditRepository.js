import { db } from '../database/index.js';

export function log(action, detail, ip) {
  db.prepare('INSERT INTO controller_audit (action, detail, ip) VALUES (?, ?, ?)').run(action, String(detail ?? '').slice(0, 500), ip ?? null);
}

export function list({ limit, offset }) {
  return db.prepare('SELECT * FROM controller_audit ORDER BY id DESC LIMIT ? OFFSET ?').all(limit, offset);
}

export function count() {
  return db.prepare('SELECT COUNT(*) AS n FROM controller_audit').get().n;
}
