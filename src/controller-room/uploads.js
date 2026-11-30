import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import sharp from 'sharp';
import { env, rootDir } from '../config/env.js';
import { IMAGE_HOSTS, VIDEO_HOSTS } from '../config/security.js';
import { db } from '../database/index.js';
import { flash, backTo } from './security.js';

export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
export const MAX_IMAGES = 12;
// Smaller copies made for every photo, so listings never download the full-size original.
export const VARIANT_WIDTHS = [480, 960, 1600];

const lotsDir = () => path.join(env.uploadDir, 'lots');
const ORIGINAL = /^\/uploads\/lots\/([a-f0-9]{32})\.(jpg|png|webp|gif)$/;
const publicDir = path.join(rootDir, 'public');

// Every file that belongs to one photo starts with the same 32-character id.
export const idOf = (name) => name.slice(0, 32);
export const isManagedUpload = (url) => ORIGINAL.test(url);

// ---------- Reading the multipart form (photos + text fields) ----------

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: MAX_IMAGES, fields: 200, fieldSize: 1024 * 1024, parts: 260 },
});

const MESSAGES = {
  LIMIT_FILE_SIZE: `One of the photos is bigger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB. Nothing was saved. Choose smaller photos.`,
  LIMIT_FILE_COUNT: `You can upload up to ${MAX_IMAGES} photos at once. Nothing was saved.`,
  LIMIT_UNEXPECTED_FILE: 'Unexpected file upload. Nothing was saved.',
};

// Runs only for multipart forms; normal forms pass straight through.
export function readMultipart(req, res, next) {
  if (!req.is('multipart/form-data')) {
    return next();
  }

  upload.array('newImages', MAX_IMAGES)(req, res, (error) => {
    if (!error) return next();

    flash(req, 'error', MESSAGES[error.code] ?? 'The form could not be read. Nothing was saved.');
    res.redirect(303, backTo(req));
  });
}

// ---------- Checking and storing photos ----------

// Looks at the file's first bytes, not its name or the type the browser claims.
export function sniffImage(buffer) {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer.subarray(0, 6).toString('latin1') === 'GIF87a' || buffer.subarray(0, 6).toString('latin1') === 'GIF89a') return 'gif';
  if (buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

// Writes the smaller copies. sharp also decodes the picture, so a file that only pretends to be a photo is refused here.
async function writeVariants(buffer, id) {
  await Promise.all(
    VARIANT_WIDTHS.map((width) =>
      sharp(buffer, { limitInputPixels: 50_000_000, failOn: 'error' })
        .rotate()
        .resize({ width, withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 82, mozjpeg: true })
        .toFile(path.join(lotsDir(), `${id}-w${width}.jpg`)),
    ),
  );
}

// Stores one photo (the original plus its smaller copies). Returns its address, or null if the file is not a photo.
export async function saveImage(buffer) {
  const extension = sniffImage(buffer);

  if (!extension) return null;

  fs.mkdirSync(lotsDir(), { recursive: true });
  const id = crypto.randomBytes(16).toString('hex');

  try {
    await writeVariants(buffer, id);
    fs.writeFileSync(path.join(lotsDir(), `${id}.${extension}`), buffer, { flag: 'wx' });
  } catch {
    removeFilesFor(id);
    return null;
  }

  return `/uploads/lots/${id}.${extension}`;
}

// Accepts only photo addresses the site can actually show: its own uploads, its built-in /images files,
// and the allow-listed remote hosts (the page's security policy blocks every other host).
export function validImageUrl(value) {
  const url = String(value ?? '').trim();

  if (url.length === 0 || url.length > 500) return null;

  if (ORIGINAL.test(url)) return fs.existsSync(path.join(lotsDir(), path.basename(url))) ? url : null;

  if (url.startsWith('/images/')) {
    const file = path.resolve(publicDir, `.${path.posix.normalize(url)}`);
    return /^\/images\/[A-Za-z0-9._/-]+$/.test(url) && file.startsWith(publicDir + path.sep) && fs.existsSync(file) ? url : null;
  }

  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && IMAGE_HOSTS.includes(parsed.origin) ? url : null;
  } catch {
    return null;
  }
}

export function validVideoUrl(value) {
  try {
    const parsed = new URL(String(value).trim());
    return parsed.protocol === 'https:' && VIDEO_HOSTS.includes(parsed.origin) ? parsed.href : null;
  } catch {
    return null;
  }
}

// ---------- Cleaning up ----------

function removeFilesFor(id) {
  let names = [];

  try {
    names = fs.readdirSync(lotsDir());
  } catch {
    return; // nothing has been uploaded yet
  }

  for (const name of names) {
    if (idOf(name) === id) fs.rmSync(path.join(lotsDir(), name), { force: true });
  }
}

function referencedIds() {
  const used = new Set();

  for (const row of db.prepare('SELECT image_url, gallery_json FROM lots').all()) {
    used.add(idOf(path.basename(row.image_url)));
    for (const url of JSON.parse(row.gallery_json)) used.add(idOf(path.basename(url)));
  }
  for (const row of db.prepare('SELECT image_url FROM manifest_lines WHERE image_url IS NOT NULL').all()) {
    used.add(idOf(path.basename(row.image_url)));
  }

  return used;
}

// Deletes the files of uploaded photos that no pallet or manifest line uses any more.
export function removeUnusedUploads(candidates) {
  const used = referencedIds();

  for (const url of new Set(candidates)) {
    if (isManagedUpload(url) && !used.has(idOf(path.basename(url)))) {
      removeFilesFor(idOf(path.basename(url)));
    }
  }
}

// Photos that no longer belong to anything are removed once they are over an hour old (for example a form that was never saved).
export function sweepOrphanUploads() {
  let names;

  try {
    names = fs.readdirSync(lotsDir());
  } catch {
    return 0;
  }

  const used = referencedIds();
  let removed = 0;

  for (const name of names) {
    const file = path.join(lotsDir(), name);

    if (!used.has(idOf(name)) && Date.now() - fs.statSync(file).mtimeMs > 60 * 60 * 1000) {
      fs.rmSync(file, { force: true });
      removed += 1;
    }
  }

  return removed;
}

// Makes the smaller copies for photos uploaded before they existed. Works in small steps so the server stays responsive.
export async function backfillVariants() {
  let made = 0;
  let names = [];

  try {
    names = fs.readdirSync(lotsDir()).filter((name) => /^[a-f0-9]{32}\.(jpg|png|webp|gif)$/.test(name));
  } catch {
    return 0;
  }

  for (const name of names) {
    const id = idOf(name);
    if (fs.existsSync(path.join(lotsDir(), `${id}-w${VARIANT_WIDTHS[0]}.jpg`))) continue;

    try {
      await writeVariants(fs.readFileSync(path.join(lotsDir(), name)), id);
      made += 1;
    } catch (error) {
      console.error(`[photos] could not make small copies of ${name}`, error.message);
    }

    await new Promise((resolve) => setImmediate(resolve)); // let real visitors' requests run between photos
  }

  return made;
}

export const lotsFolder = lotsDir;
