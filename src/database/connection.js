import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { env } from '../config/env.js';

export function openDatabase(filePath = env.databasePath) {
  if (filePath !== ':memory:') {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }

  const db = new Database(filePath);
  db.pragma('journal_mode = WAL');
  // WAL with NORMAL durability: committed data survives a crash of the application; only a power cut during a write can lose the last commits.
  // This avoids waiting for a disk flush on every write, which matters a lot once many visitors sign in or add to a cart.
  db.pragma('synchronous = NORMAL');
  db.pragma('temp_store = MEMORY');
  db.pragma('cache_size = -32000');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  // Compiling a SQL statement is slow compared with running it, and the app runs the same statements over and over.
  // Keep the compiled statements, so each request only binds values and runs them. (Bounded, so it cannot grow without limit.)
  const prepare = db.prepare.bind(db);
  const statements = new Map();
  db.prepare = (sql) => {
    let statement = statements.get(sql);
    if (!statement) {
      statement = prepare(sql);
      if (statements.size < 500) statements.set(sql, statement);
    }
    return statement;
  };

  return db;
}
