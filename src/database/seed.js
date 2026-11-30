import fs from 'node:fs';
import path from 'node:path';

const dataDir = path.join(import.meta.dirname, '../data');
const MAX_STORED_LINES = 150;

const readJson = (fileName) => JSON.parse(fs.readFileSync(path.join(dataDir, fileName), 'utf8'));

// Turns "SKU x quantity" rows into one manifest line per unit, interleaving SKUs so the
// first lines show variety (this is how the design previews the first five lines).
function expandManifest(skus, lineLimit) {
  const remaining = skus.map((sku) => sku[4]);
  const lines = [];

  while (lines.length < lineLimit && remaining.some((quantity) => quantity > 0)) {
    skus.forEach((sku, index) => {
      if (remaining[index] > 0 && lines.length < lineLimit) {
        const [upc, description, condition, msrp] = sku;
        lines.push({ upc, description, condition, msrpCents: Math.round(msrp * 100) });
        remaining[index] -= 1;
      }
    });
  }

  return lines;
}

// The categories alone. Always created on an empty database, even in production (where the sample pallets are not).
export function seedCategories(db) {
  const divisions = readJson('divisions.json');
  const insert = db.prepare('INSERT OR IGNORE INTO divisions (slug, name, blurb, icon, sort_order) VALUES (@slug, @name, @blurb, @icon, @sortOrder)');
  db.transaction(() => divisions.forEach((division, index) => insert.run({ ...division, sortOrder: index })))();
}

function seedLots(db, lots) {
  const divisions = readJson('divisions.json');

  const insertDivision = db.prepare(
    'INSERT OR IGNORE INTO divisions (slug, name, blurb, icon, sort_order) VALUES (@slug, @name, @blurb, @icon, @sortOrder)',
  );

  const insertLot = db.prepare(`
    INSERT INTO lots (
      lot_number, kind, division_slug, title, short_title,
      condition_label, condition_tone, condition_group,
      units, pallets, msrp_cents, price_cents, location_label,
      ribbon, is_flash, is_featured, stock, min_order,
      image_url, gallery_json, video_url
    ) VALUES (
      @lotNumber, @kind, @division, @title, @shortTitle,
      @conditionLabel, @conditionTone, @conditionGroup,
      @units, @pallets, @msrpCents, @priceCents, @location,
      @ribbon, @flash, @featured, @stock, @minOrder,
      @image, @gallery, @video
    )
  `);

  const insertLine = db.prepare(`
    INSERT INTO manifest_lines (lot_id, line_no, upc, description, condition, msrp_cents)
    VALUES (@lotId, @lineNo, @upc, @description, @condition, @msrpCents)
  `);

  const seedAll = db.transaction(() => {
    divisions.forEach((division, index) => insertDivision.run({ ...division, sortOrder: index }));

    for (const lot of lots) {
      const result = insertLot.run({
        lotNumber: lot.lotNumber,
        kind: lot.kind,
        division: lot.division,
        title: lot.title,
        shortTitle: lot.shortTitle,
        conditionLabel: lot.condition.label,
        conditionTone: lot.condition.tone,
        conditionGroup: lot.condition.group,
        units: lot.units,
        pallets: lot.pallets,
        msrpCents: Math.round(lot.msrp * 100),
        priceCents: Math.round(lot.price * 100),
        location: lot.location,
        ribbon: lot.ribbon ?? null,
        flash: lot.flash ? 1 : 0,
        featured: lot.featured ? 1 : 0,
        stock: lot.stock,
        minOrder: lot.minOrder ?? 1,
        image: lot.image,
        gallery: JSON.stringify(lot.gallery),
        video: lot.video ?? null,
      });

      const lines = expandManifest(lot.manifest, Math.min(lot.units, MAX_STORED_LINES));
      lines.forEach((line, index) => {
        insertLine.run({ lotId: result.lastInsertRowid, lineNo: index + 1, ...line });
      });
    }
  });

  seedAll();
}

export function seedMockData(db) {
  seedLots(db, readJson('lots.json'));
}

export function seedPublishedCatalog(db) {
  seedLots(db, readJson('publishedLots.json'));
}

function seedIfEmptyWith(db, seed) {
  const { total } = db.prepare('SELECT COUNT(*) AS total FROM lots').get();

  if (total === 0) {
    seed(db);
    return true;
  }

  return false;
}

export function seedIfEmpty(db) {
  return seedIfEmptyWith(db, seedMockData);
}

export function seedPublishedCatalogIfEmpty(db) {
  return seedIfEmptyWith(db, seedPublishedCatalog);
}
