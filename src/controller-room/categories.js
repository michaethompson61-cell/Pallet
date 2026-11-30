import { db } from '../database/index.js';
import * as divisionRepository from '../repositories/divisionRepository.js';
import { go, renderPage } from './render.js';
import { audit } from './security.js';
import { parse } from './validators.js';
import { z } from 'zod';

const SLUG = /^[a-z0-9][a-z0-9-]{1,59}$/;
const ICON = /^[a-z][a-z_]{1,39}$/;

// "drill, saw; Dewalt" -> "drill,saw,dewalt" (lower case, no duplicates, sensible limits)
export function cleanKeywords(text) {
  const items = [...new Set(String(text ?? '').toLowerCase().split(/[,;\n]/).map((item) => item.trim().replace(/\s+/g, ' ')).filter(Boolean))];
  return items.filter((item) => item.length <= 60).slice(0, 80).join(',');
}

export const categorySchema = z.object({
  name: z.string().trim().min(2, 'The name needs at least 2 characters.').max(60, 'The name must be 60 characters or fewer.'),
  slug: z.string().trim().toLowerCase().optional().default(''),
  blurb: z.string().trim().max(200, 'The description must be 200 characters or fewer.').default(''),
  icon: z.string().trim().toLowerCase().regex(ICON, 'The icon must be a Material Symbols name such as "inventory_2" (letters and underscores).').default('inventory_2'),
  sort: z.coerce.number({ error: 'The order must be a number.' }).int().min(0).max(999).default(0),
  visible: z.preprocess((value) => value === 'on' || value === 'yes' || value === '1', z.boolean()),
  keywords: z.string().max(2000).default(''),
});

const toSlug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

function renderList(res, extra = {}, status = 200) {
  const categories = divisionRepository.findAll().map((division) => ({ ...division, lots: divisionRepository.countLots(division.slug) }));
  renderPage(res, 'categories', { section: 'categories', title: "Categories | Controller's Room", categories, errors: {}, values: {}, adding: false, ...extra }, status);
}

export const list = (req, res) => renderList(res);

export function create(req, res) {
  const { data, errors } = parse(categorySchema, req.body);
  const slug = (data?.slug || toSlug(req.body.name ?? '')).toLowerCase();

  if (errors || !SLUG.test(slug)) {
    return renderList(res, { errors: errors ?? { slug: 'The web address for this category can only use letters, numbers and dashes.' }, values: req.body, adding: true }, 422);
  }

  if (divisionRepository.findBySlug(slug)) {
    return renderList(res, { errors: { slug: `A category with the address "${slug}" already exists. Choose another address.` }, values: req.body, adding: true }, 422);
  }

  divisionRepository.insert({ slug, name: data.name, blurb: data.blurb, icon: data.icon, sort: data.sort, visible: data.visible ? 1 : 0, keywords: cleanKeywords(data.keywords) });
  audit(req, 'category-created', `${data.name} (${slug})`);
  go(req, res, 'success', `The category "${data.name}" was added. It is at /category/${slug}.`, '/categories');
}

export function update(req, res) {
  const current = divisionRepository.findBySlug(req.params.slug);

  if (!current) {
    return go(req, res, 'error', 'That category no longer exists.', '/categories');
  }

  const { data, errors } = parse(categorySchema, { ...req.body, slug: current.slug });

  if (errors) {
    return renderList(res, { errors, values: { ...req.body, slug: current.slug }, adding: false }, 422);
  }

  divisionRepository.update({ slug: current.slug, name: data.name, blurb: data.blurb, icon: data.icon, sort: data.sort, visible: data.visible ? 1 : 0, keywords: cleanKeywords(data.keywords) });
  audit(req, 'category-updated', `${data.name} (${current.slug}), ${data.visible ? 'shown' : 'hidden'}`);
  go(req, res, 'success', `Saved "${data.name}". ${data.visible ? 'It is shown to customers.' : 'It is hidden from customers.'}`, '/categories');
}

// Deleting a category moves its pallets to another category first (chosen by the owner), in one transaction.
export function remove(req, res) {
  const current = divisionRepository.findBySlug(req.params.slug);

  if (!current) {
    return go(req, res, 'error', 'That category no longer exists.', '/categories');
  }

  const others = divisionRepository.findAll().filter((division) => division.slug !== current.slug);
  if (others.length === 0) {
    return go(req, res, 'error', 'You cannot delete the last category. Add another one first.', '/categories');
  }

  const count = divisionRepository.countLots(current.slug);
  const target = others.find((division) => division.slug === req.body.moveTo);

  if (count > 0 && !target) {
    return go(req, res, 'error', `"${current.name}" still has ${count} pallet(s). Choose the category to move them to, then delete.`, '/categories');
  }

  let moved = 0;
  db.transaction(() => {
    if (count > 0) moved = divisionRepository.moveLots(current.slug, target.slug);
    divisionRepository.remove(current.slug);
  })();

  audit(req, 'category-deleted', `${current.name} (${current.slug})${moved ? `, ${moved} pallet(s) moved to ${target.name}` : ''}`);
  go(req, res, 'success', `"${current.name}" was deleted${moved ? `, and its ${moved} pallet(s) were moved to "${target.name}"` : ''}.`, '/categories');
}
