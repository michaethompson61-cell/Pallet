import { db } from '../database/index.js';

const PUBLIC_COLUMNS = 'id, email, full_name, business_name, phone, created_at';

export function create({ email, passwordHash, fullName, businessName, phone }) {
  const result = db
    .prepare('INSERT INTO users (email, password_hash, full_name, business_name, phone) VALUES (?, ?, ?, ?, ?)')
    .run(email, passwordHash, fullName, businessName, phone);
  return Number(result.lastInsertRowid);
}

export function findByEmail(email) {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(email);
}

export function findById(id) {
  return db.prepare(`SELECT ${PUBLIC_COLUMNS} FROM users WHERE id = ?`).get(id);
}

// Full row including password_hash: only for checking a password, never pass it to a template.
export function findAuthById(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

export function updateProfile(id, { email, fullName, businessName, phone }) {
  db.prepare('UPDATE users SET email = ?, full_name = ?, business_name = ?, phone = ? WHERE id = ?').run(email, fullName, businessName, phone, id);
}

export function updatePasswordHash(id, passwordHash) {
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, id);
}

export function remove(id) {
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
}

// Wipes every personal detail but keeps the row, because past orders (invoices) must still point at a buyer.
export function anonymize(id, { email, passwordHash }) {
  db.prepare("UPDATE users SET email = ?, password_hash = ?, full_name = 'Deleted account', business_name = 'Deleted account', phone = '' WHERE id = ?").run(email, passwordHash, id);
}
