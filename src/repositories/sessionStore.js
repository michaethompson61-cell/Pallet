import session from 'express-session';
import { db } from '../database/index.js';

const ONE_DAY = 24 * 60 * 60 * 1000;
const TOUCH_EVERY_MS = 15 * 60 * 1000;

// express-session store backed by SQLite so logins and carts survive restarts.
export class SqliteSessionStore extends session.Store {
  constructor() {
    super();
    const timer = setInterval(() => this.removeExpired(), 15 * 60 * 1000);
    timer.unref();
  }

  removeExpired() {
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
  }

  get(sid, callback) {
    try {
      const row = db.prepare('SELECT data, expires_at FROM sessions WHERE sid = ?').get(sid);
      callback(null, row && row.expires_at > Date.now() ? JSON.parse(row.data) : null);
    } catch (error) {
      callback(error);
    }
  }

  set(sid, data, callback) {
    try {
      const expiresAt = data.cookie?.expires ? new Date(data.cookie.expires).getTime() : Date.now() + ONE_DAY;
      db.prepare(`
        INSERT INTO sessions (sid, data, expires_at) VALUES (?, ?, ?)
        ON CONFLICT (sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at
      `).run(sid, JSON.stringify(data), expiresAt);
      callback?.(null);
    } catch (error) {
      callback?.(error);
    }
  }

  // Called on every response when the session is "rolling": it only moves the expiry forward, never rewrites the data,
  // and skips the write altogether while the stored expiry is still recent (so a busy visitor does not write on every page).
  touch(sid, data, callback) {
    try {
      const expiresAt = data.cookie?.expires ? new Date(data.cookie.expires).getTime() : Date.now() + ONE_DAY;
      const row = db.prepare('SELECT expires_at FROM sessions WHERE sid = ?').get(sid);

      if (!row) {
        this.set(sid, data, callback);
        return;
      }

      if (expiresAt - row.expires_at >= TOUCH_EVERY_MS) {
        db.prepare('UPDATE sessions SET expires_at = ? WHERE sid = ?').run(expiresAt, sid);
      }
      callback?.(null);
    } catch (error) {
      callback?.(error);
    }
  }

  destroy(sid, callback) {
    try {
      db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
      callback?.(null);
    } catch (error) {
      callback?.(error);
    }
  }
}

// Signs a user out of every device: removes all stored sessions that belong to them.
export function destroySessionsForUser(userId) {
  db.prepare("DELETE FROM sessions WHERE json_extract(data, '$.userId') = ?").run(userId);
}
