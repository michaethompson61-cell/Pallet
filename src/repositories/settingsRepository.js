import { db } from '../database/index.js';

export function get(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);

  try {
    return row ? JSON.parse(row.value) : null;
  } catch {
    return null;
  }
}

export function set(key, value) {
  db.prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, JSON.stringify(value));
}
