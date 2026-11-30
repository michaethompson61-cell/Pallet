import * as data from './data.js';
import * as intakeRepository from '../repositories/intakeRepository.js';
import { cleanQuery, go, paging, renderPage } from './render.js';
import { audit } from './security.js';
import { MAX_IMAGES, isManagedUpload, removeUnusedUploads, saveImage, validImageUrl, validVideoUrl } from './uploads.js';
import { lotSchema, manifestToText, parse, parseManifest } from './validators.js';

const EMPTY = { lotNumber: '', kind: 'pallet', division: '', title: '', shortTitle: '', conditionLabel: '', conditionTone: 'amber', conditionGroup: '', units: '', pallets: '1', msrp: '', price: '', location: '', ribbon: '', isFlash: '', isFeatured: '', stock: '1', minOrder: '1', video: '' };

const toValues = (row) => ({
  lotNumber: row.lot_number, kind: row.kind, division: row.division_slug, title: row.title, shortTitle: row.short_title,
  conditionLabel: row.condition_label, conditionTone: row.condition_tone, conditionGroup: row.condition_group,
  units: row.units > 0 ? String(row.units) : '', pallets: String(row.pallets), msrp: row.msrp_cents > 0 ? (row.msrp_cents / 100).toFixed(2) : '', price: row.price_cents > 0 ? (row.price_cents / 100).toFixed(2) : '',
  location: row.location_label, ribbon: row.ribbon ?? '', isFlash: row.is_flash ? 'on' : '', isFeatured: row.is_featured ? 'on' : '',
  stock: String(row.stock), minOrder: String(row.min_order), video: row.video_url ?? '',
});

function renderForm(res, { mode, lot = null, values, errors = {}, images, manifestText, orderCount = 0, intakeId = null, intakeSource = null, intakeWarnings = [] }, status = 200) {
  renderPage(res, 'pallets/form', {
    section: 'pallets', mode, lot, values, errors, images, manifestText, orderCount, intakeId, intakeSource, intakeWarnings,
    divisions: data.divisions(), maxImages: MAX_IMAGES,
    title: mode === 'new' ? "New pallet | Controller's Room" : `Edit lot ${lot.lot_number} | Controller's Room`,
  }, status);
}

// ---------- Photos ----------

// Gathers the photo list from the form: photos already on the pallet (hidden fields), pasted addresses, and new uploads.
// New uploads are saved straight away, so if the form has a mistake the photos are not lost when it is shown again.
async function collectImages(req) {
  const problems = [];
  const kept = [];
  const seen = new Set();
  const add = (url) => { if (!seen.has(url)) { seen.add(url); kept.push(url); } };

  for (const raw of [].concat(req.body.images ?? [])) {
    const url = validImageUrl(raw);
    if (url) add(url);
    else problems.push('One of the existing photos could not be found any more, so it was dropped.');
  }

  for (const raw of String(req.body.imageUrls ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
    const url = validImageUrl(raw);
    if (url) add(url);
    else problems.push(`"${raw.slice(0, 60)}" is not a usable photo address. Upload the photo instead, or use an images.pexels.com / lh3.googleusercontent.com link.`);
  }

  const savedNew = [];
  for (const file of req.files ?? []) {
    const url = await saveImage(file.buffer);
    if (url) { savedNew.push(url); add(url); }
    else problems.push(`"${file.originalname.slice(0, 60)}" is not a JPG, PNG, WebP or GIF photo.`);
  }

  let images = kept;
  const main = String(req.body.mainImage ?? '');
  const mainUrl = main.startsWith('new:') ? savedNew[Number(main.slice(4))] : main;

  if (mainUrl && images.includes(mainUrl)) {
    images = [mainUrl, ...images.filter((url) => url !== mainUrl)];
  }

  if (images.length > MAX_IMAGES) problems.push(`A pallet can have up to ${MAX_IMAGES} photos. Remove ${images.length - MAX_IMAGES}.`);
  if (images.length === 0) problems.push('Add at least one photo.');

  return { images, problems };
}

// ---------- List ----------

export function list(req, res) {
  const filters = { q: cleanQuery(req.query.q), division: cleanQuery(req.query.division, 40), stock: ['in', 'out'].includes(req.query.stock) ? req.query.stock : '' };
  const { total } = data.listLots(filters, { limit: 1, offset: 0 });
  const page = paging(req, total);
  const { rows } = data.listLots(filters, { limit: page.limit, offset: page.offset });

  renderPage(res, 'pallets/list', { section: 'pallets', title: "Pallets | Controller's Room", rows, filters, divisions: data.divisions(), ...page });
}

// ---------- Create ----------

export function showNew(req, res) {
  renderForm(res, { mode: 'new', values: EMPTY, images: [], manifestText: '' });
}

// Checks everything that needs the database (or the photo list) and returns all problems together.
async function validate(req, id = 0) {
  const { data: parsed, errors = {} } = parse(lotSchema, req.body);
  const manifest = parseManifest(req.body.manifest);
  const photos = await collectImages(req);
  const problems = { ...errors };

  if (parsed) {
    parsed.division ||= 'unsorted'; // no category chosen: the pallet is kept in the "Unsorted" placeholder
    if (data.lotNumberTaken(parsed.lotNumber, id)) problems.lotNumber = `Lot number ${parsed.lotNumber} is already used by another pallet.`;
    if (!data.divisions().some((division) => division.slug === parsed.division)) problems.division = 'Choose a category from the list.';
    if (parsed.video && !validVideoUrl(parsed.video)) problems.video = 'The video must be an https://videos.pexels.com link (or leave it empty).';
  }

  if (manifest.errors.length) problems.manifest = manifest.errors.slice(0, 5).join(' ');
  if (photos.problems.length) problems.images = photos.problems.join(' ');

  return { parsed, manifest, photos, problems };
}

export async function create(req, res) {
  const { parsed, manifest, photos, problems } = await validate(req);

  if (Object.keys(problems).length > 0) {
    return renderForm(res, { mode: 'new', values: { ...EMPTY, ...req.body }, errors: problems, images: photos.images, manifestText: String(req.body.manifest ?? ''), intakeId: req.body.intakeId ?? null, intakeSource: req.body.intakeSource ?? null }, 422);
  }

  const id = data.createLot(parsed, photos.images, manifest.lines);
  if (/^[a-f0-9]{32}$/.test(req.body.intakeId ?? '')) intakeRepository.markPublished(req.body.intakeId, parsed.lotNumber);
  audit(req, 'pallet-created', `Lot ${parsed.lotNumber}: ${parsed.shortTitle}`);
  go(req, res, 'success', `Pallet ${parsed.lotNumber} was created and is now on sale.`, `/pallets/${id}`);
}

// ---------- Edit ----------

function loadLot(req, res) {
  const lot = data.getLot(Number(req.params.id));

  if (!lot) {
    go(req, res, 'error', 'That pallet no longer exists.', '/pallets');
    return null;
  }

  return lot;
}

export function showEdit(req, res) {
  const lot = loadLot(req, res);
  if (!lot) return;

  renderForm(res, { mode: 'edit', lot, values: toValues(lot), images: JSON.parse(lot.gallery_json), manifestText: manifestToText(data.manifestFor(lot.id)), orderCount: data.orderCountForLot(lot.id) });
}

export async function update(req, res) {
  const lot = loadLot(req, res);
  if (!lot) return;

  const { parsed, manifest, photos, problems } = await validate(req, lot.id);

  if (Object.keys(problems).length > 0) {
    return renderForm(res, { mode: 'edit', lot, values: { ...toValues(lot), ...req.body }, errors: problems, images: photos.images, manifestText: String(req.body.manifest ?? ''), orderCount: data.orderCountForLot(lot.id) }, 422);
  }

  const before = JSON.parse(lot.gallery_json);
  data.updateLot(lot.id, parsed, photos.images, manifest.lines);
  removeUnusedUploads(before);
  audit(req, 'pallet-updated', `Lot ${parsed.lotNumber}: ${parsed.shortTitle}`);
  go(req, res, 'success', `Pallet ${parsed.lotNumber} was saved.`, `/pallets/${lot.id}`);
}

// ---------- Delete ----------

export function remove(req, res) {
  const lot = loadLot(req, res);
  if (!lot) return;

  data.deleteLot(lot.id);
  removeUnusedUploads([...JSON.parse(lot.gallery_json), lot.image_url].filter(isManagedUpload));
  audit(req, 'pallet-deleted', `Lot ${lot.lot_number}: ${lot.short_title}`);
  go(req, res, 'success', `Pallet ${lot.lot_number} was deleted.`, '/pallets');
}
