import { db } from '../database/index.js';

export const insert = (row) =>
  db
    .prepare(`
      INSERT INTO intake_posts (id, source_url, post_text, values_json, manifest_text, images_json, warnings_json, status, created_at)
      VALUES (@id, @sourceUrl, @postText, @valuesJson, @manifestText, @imagesJson, @warningsJson, 'draft', @createdAt)
    `)
    .run(row);

export const get = (id) => db.prepare('SELECT * FROM intake_posts WHERE id = ?').get(id) ?? null;

export const recent = (limit = 10) =>
  db.prepare('SELECT id, source_url, status, lot_number, created_at, values_json FROM intake_posts ORDER BY created_at DESC LIMIT ?').all(limit);

// A post that was already published is reported first, then a draft.
export const bySource = (url) =>
  db.prepare("SELECT id, status, lot_number FROM intake_posts WHERE source_url = ? ORDER BY (status = 'published') DESC, created_at DESC LIMIT 1").get(url) ?? null;

export const markPublished = (id, lotNumber) =>
  db.prepare("UPDATE intake_posts SET status = 'published', lot_number = ? WHERE id = ? AND status = 'draft'").run(lotNumber, id).changes === 1;

export const markDiscarded = (id) => db.prepare("UPDATE intake_posts SET status = 'discarded' WHERE id = ? AND status = 'draft'").run(id).changes === 1;

// The number after the highest numeric lot number, so new pallets get a free number by default.
// Numbers that open drafts already suggested are skipped too, so two drafts never get the same number by default.
export function nextLotNumber() {
  const fromLots = db.prepare("SELECT MAX(CAST(lot_number AS INTEGER)) AS top FROM lots WHERE lot_number GLOB '[0-9]*' AND lot_number NOT GLOB '*[^0-9]*'").get().top;
  const fromDrafts = db
    .prepare("SELECT MAX(CAST(json_extract(values_json, '$.lotNumber') AS INTEGER)) AS top FROM intake_posts WHERE status = 'draft' AND json_extract(values_json, '$.lotNumber') GLOB '[0-9]*'")
    .get().top;
  return String(Math.max(fromLots ?? 0, fromDrafts ?? 0, 4799) + 1);
}
