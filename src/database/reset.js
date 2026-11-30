import fs from 'node:fs';
import { env } from '../config/env.js';
import { openDatabase } from './connection.js';
import { migrate } from './migrate.js';
import { seedMockData } from './seed.js';

// Deletes the SQLite file and rebuilds it from src/data/*.json. Development use only.
if (env.isProduction) {
  console.error('Refusing to reset the database in production.');
  process.exit(1);
}

for (const suffix of ['', '-wal', '-shm']) {
  fs.rmSync(`${env.databasePath}${suffix}`, { force: true });
}

const db = openDatabase();
migrate(db);
seedMockData(db);
db.close();
console.log('Database reset and mock data loaded.');
