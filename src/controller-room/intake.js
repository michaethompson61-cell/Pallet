import crypto from 'node:crypto';
import * as divisionRepository from '../repositories/divisionRepository.js';
import * as intakeRepository from '../repositories/intakeRepository.js';
import { parsePost } from '../services/postParser.js';
import * as data from './data.js';
import { go, renderPage } from './render.js';
import { audit } from './security.js';
import { MAX_IMAGES, removeUnusedUploads, saveImage } from './uploads.js';

// Only links to Facebook are accepted (the post is the source of the pallet).
const FACEBOOK = /^https:\/\/(www\.|m\.|web\.)?(facebook\.com|fb\.com|fb\.watch)\//i;
const HEX32 = /^[a-f0-9]{32}$/;

function renderIntakeList(res, extra = {}, status = 200) {
  renderPage(res, 'intake/index', {
    section: 'pallets',
    title: "Add from a Facebook post | Controller's Room",
    recent: intakeRepository.recent().map((row) => ({ ...row, values: JSON.parse(row.values_json) })),
    errors: {},
    values: {},
    ...extra,
  }, status);
}

export const page = (req, res) => renderIntakeList(res);

// Reads the pasted post and saves a draft. Nothing is published here: the owner reviews the draft first.
export async function create(req, res) {
  const url = String(req.body.sourceUrl ?? '').trim();
  const postText = String(req.body.postText ?? '').replace(/\r/g, '').trim();
  const errors = {};

  if (!FACEBOOK.test(url) || url.length > 500) errors.sourceUrl = 'Paste the link of the Facebook post (it starts with https://www.facebook.com/).';
  if (postText.length < 20) errors.postText = 'Paste the text of the post (at least a sentence). On Facebook, select the post text, copy it and paste it here.';
  if (postText.length > 10000) errors.postText = 'That text is too long. Paste just the post, not the comments.';

  const files = req.files ?? [];
  if (files.length > MAX_IMAGES) errors.newImages = `Up to ${MAX_IMAGES} photos per post.`;

  if (Object.keys(errors).length) {
    return renderIntakeList(res, { errors, values: { sourceUrl: url, postText } }, 422);
  }

  const images = [];
  const photoProblems = [];
  for (const file of files.slice(0, MAX_IMAGES)) {
    const saved = await saveImage(file.buffer);
    if (saved) images.push(saved);
    else photoProblems.push(`"${file.originalname.slice(0, 60)}" is not a JPG, PNG, WebP or GIF photo.`);
  }

  if (photoProblems.length) {
    removeUnusedUploads(images);
    return renderIntakeList(res, { errors: { newImages: photoProblems.join(' ') }, values: { sourceUrl: url, postText } }, 422);
  }

  const categories = divisionRepository.findAll().filter((division) => division.visible === 1);
  const parsed = parsePost({ text: postText, categories, nextLotNumber: intakeRepository.nextLotNumber() });
  const warnings = [...parsed.warnings];

  if (images.length === 0) warnings.push('No photos were attached. Add the pallet photos on the next page before publishing.');

  const earlier = intakeRepository.bySource(url);
  if (earlier) {
    warnings.unshift(earlier.status === 'published' ? `This post was already published as LOT #${earlier.lot_number}. Check you are not adding it twice.` : 'This post is already waiting as another draft.');
  }

  const id = crypto.randomBytes(16).toString('hex');
  intakeRepository.insert({
    id,
    sourceUrl: url,
    postText,
    valuesJson: JSON.stringify(parsed.values),
    manifestText: parsed.manifestText,
    imagesJson: JSON.stringify(images),
    warningsJson: JSON.stringify(warnings),
    createdAt: Date.now(),
  });

  audit(req, 'intake-read', `${url} -> ${parsed.values.division || 'no category'}, ${warnings.length} note(s)`);
  go(req, res, warnings.length ? 'info' : 'success', `The post was read. Check the pallet below${warnings.length ? ` (${warnings.length} note(s) to look at)` : ''}, then publish it.`, `/intake/${id}`);
}

// The draft is the normal new-pallet form, filled in from the post.
export function review(req, res) {
  const draft = HEX32.test(req.params.id) ? intakeRepository.get(req.params.id) : null;

  if (!draft) {
    return go(req, res, 'error', 'That draft was not found.', '/intake');
  }

  if (draft.status !== 'draft') {
    const message = draft.status === 'published' ? `This post was already published as LOT #${draft.lot_number}.` : 'This draft was discarded.';
    const published = draft.lot_number ? data.lotByNumber(draft.lot_number) : null;
    return go(req, res, 'info', message, published ? `/pallets/${published.id}` : '/intake');
  }

  const images = JSON.parse(draft.images_json);
  const values = JSON.parse(draft.values_json);
  const warnings = JSON.parse(draft.warnings_json);

  renderPage(res, 'pallets/form', {
    section: 'pallets',
    mode: 'new',
    lot: null,
    values,
    errors: {},
    images,
    manifestText: draft.manifest_text,
    orderCount: 0,
    divisions: data.divisions(),
    maxImages: MAX_IMAGES,
    title: 'Review the post | Controller\'s Room',
    intakeId: draft.id,
    intakeSource: draft.source_url,
    intakeWarnings: warnings,
  });
}

export function discard(req, res) {
  const draft = HEX32.test(req.params.id) ? intakeRepository.get(req.params.id) : null;

  if (!draft || draft.status !== 'draft') {
    return go(req, res, 'error', 'This draft cannot be discarded (it is already published or gone).', '/intake');
  }

  intakeRepository.markDiscarded(draft.id);
  removeUnusedUploads(JSON.parse(draft.images_json));
  audit(req, 'intake-discarded', draft.source_url);
  go(req, res, 'success', 'The draft was discarded. Its photos were removed.', '/intake');
}
