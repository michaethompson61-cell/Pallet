import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, it } from 'node:test';
import { seedCategories, seedPublishedCatalogIfEmpty } from '../src/database/seed.js';
import { applyCategoryDefaults, applyExtraCategories, ensureSystemCategories } from '../src/database/categoryDefaults.js';

describe('published catalog seed', () => {
  it('seeds the priced featured catalog and its deployable photos into a fresh database', () => {
    const db = new Database(':memory:');

    try {
      db.exec(fs.readFileSync(path.join(import.meta.dirname, '../src/database/schema.sql'), 'utf8'));
      seedCategories(db);
      applyCategoryDefaults(db);
      ensureSystemCategories(db);
      applyExtraCategories(db);

      assert.equal(seedPublishedCatalogIfEmpty(db), true);

      const summary = db.prepare(`
        SELECT COUNT(*) AS lots, COUNT(DISTINCT price_cents) AS prices,
          MIN(price_cents) AS min_price, MAX(price_cents) AS max_price,
          SUM(is_featured) AS featured
        FROM lots
      `).get();
      assert.deepEqual(summary, {
        lots: 141,
        prices: 30,
        min_price: 22500,
        max_price: 110000,
        featured: 4,
      });

      const urls = [...new Set(db.prepare('SELECT image_url, gallery_json FROM lots').all()
        .flatMap((lot) => [lot.image_url, ...JSON.parse(lot.gallery_json)]))];
      assert.equal(urls.length, 417);

      for (const url of urls) {
        assert.match(url, /^\/images\/published-lots\/[a-f0-9]{32}-w960\.jpg$/);
        const file = path.join(import.meta.dirname, '../public', ...url.slice(1).split('/'));
        assert.equal(fs.existsSync(file), true, `missing published catalog photo: ${url}`);
      }

      assert.equal(seedPublishedCatalogIfEmpty(db), false);
      assert.equal(db.prepare('SELECT COUNT(*) AS total FROM lots').get().total, 141);
    } finally {
      db.close();
    }
  });
});
