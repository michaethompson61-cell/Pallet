import { db } from '../database/index.js';

// Every category, in the order the owner chose (used by the Controller's Room).
export function findAll() {
  return db.prepare('SELECT * FROM divisions ORDER BY sort_order, name').all();
}

export const findBySlug = (slug) => db.prepare('SELECT * FROM divisions WHERE slug = ?').get(slug) ?? null;

export const countLots = (slug) => db.prepare('SELECT COUNT(*) AS n FROM lots WHERE division_slug = ?').get(slug).n;

export const insert = ({ slug, name, blurb, icon, sort, visible, keywords }) =>
  db
    .prepare('INSERT INTO divisions (slug, name, blurb, icon, sort_order, visible, keywords) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(slug, name, blurb, icon, sort, visible, keywords);

export const update = ({ slug, name, blurb, icon, sort, visible, keywords }) =>
  db
    .prepare('UPDATE divisions SET name = ?, blurb = ?, icon = ?, sort_order = ?, visible = ?, keywords = ? WHERE slug = ?')
    .run(name, blurb, icon, sort, visible, keywords, slug);

// Moves every pallet of `from` into `to` (used before a category is deleted).
export const moveLots = (from, to) => db.prepare('UPDATE lots SET division_slug = ? WHERE division_slug = ?').run(to, from).changes;

export const remove = (slug) => db.prepare('DELETE FROM divisions WHERE slug = ?').run(slug);
