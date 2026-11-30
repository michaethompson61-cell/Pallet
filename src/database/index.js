import { env } from '../config/env.js';
import { openDatabase } from './connection.js';
import { migrate } from './migrate.js';
import { seedCategories, seedIfEmpty, seedPublishedCatalogIfEmpty } from './seed.js';
import { applyCategoryDefaults, applyExtraCategories, ensureSystemCategories } from './categoryDefaults.js';

// One shared connection for the whole app. Repositories import this.
export const db = openDatabase();
migrate(db);

seedCategories(db); // the categories always exist, so the menu and the pallet form work on a new install
applyCategoryDefaults(db);
ensureSystemCategories(db);
applyExtraCategories(db);

if (env.SEED_MOCK_DATA) {
  seedIfEmpty(db);
} else {
  seedPublishedCatalogIfEmpty(db);
}
