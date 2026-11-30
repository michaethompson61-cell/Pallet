import crypto from 'node:crypto';
import { db } from '../database/index.js';

export const OWNER = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;

// Takes the named lock for `ttlMs` if nobody holds it (or the previous holder's time ran out). Returns true when we got it.
export function acquire(name, ttlMs) {
  const now = Date.now();
  const result = db
    .prepare(`
      INSERT INTO leases (name, owner, expires_at) VALUES (@name, @owner, @expires)
      ON CONFLICT (name) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at
        WHERE leases.expires_at < @now OR leases.owner = excluded.owner
    `)
    .run({ name, owner: OWNER, expires: now + ttlMs, now });
  return result.changes === 1;
}

export function release(name) {
  db.prepare('DELETE FROM leases WHERE name = ? AND owner = ?').run(name, OWNER);
}
