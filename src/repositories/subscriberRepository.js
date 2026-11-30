import { db } from '../database/index.js';

export function removeByEmail(email) {
  db.prepare('DELETE FROM subscribers WHERE email = ?').run(email);
}

// Returns true when the address is new, false when it was already subscribed.
export function add(email) {
  return db.prepare('INSERT OR IGNORE INTO subscribers (email) VALUES (?)').run(email).changes > 0;
}
