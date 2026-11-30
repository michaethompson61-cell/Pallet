import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parse as parseCsv } from 'csv-parse/sync';
import yauzl from 'yauzl';
import { env } from '../config/env.js';
import { db } from '../database/index.js';
import * as auditRepository from '../repositories/auditRepository.js';
import * as importRepository from '../repositories/importRepository.js';
import { groupManifest } from '../utils/manifest.js';
import { LOT_NUMBER_PATTERN } from '../validators/patterns.js';
import * as data from './data.js';
import { MAX_IMAGE_BYTES, MAX_IMAGES, removeUnusedUploads, saveImage, sniffImage } from './uploads.js';
import { lotSchema, parse } from './validators.js';

export const LIMITS = {
  zipBytes: 250 * 1024 * 1024,
  entries: 3000,
  uncompressedTotal: 1024 * 1024 * 1024,
  csvBytes: 5 * 1024 * 1024,
  pallets: 300,
  itemRows: 20000,
  maxLinesPerPallet: 500,
  maxProblemsStored: 300,
  reviewHours: 2,
};

// A problem with the whole folder (not one row). The owner sees the message as it is.
export class ImportError extends Error {}

const stagingRoot = () => env.stagingDir;
export const stagingFolder = (jobId) => path.join(stagingRoot(), jobId);
export const tempFolder = () => path.join(stagingRoot(), 'tmp');

// ---------- Column names ----------
// The owner may title the columns in several ways; every spelling below means the same column.

const PALLET_COLUMNS = {
  lotnumber: 'lotNumber', lot: 'lotNumber', action: 'action', division: 'division', category: 'division',
  kind: 'kind', type: 'kind', title: 'title', shorttitle: 'shortTitle', conditionlabel: 'conditionLabel', condition: 'conditionLabel',
  conditiontone: 'conditionTone', tone: 'conditionTone', conditiongroup: 'conditionGroup', group: 'conditionGroup',
  units: 'units', pallets: 'pallets', msrp: 'msrp', retailmsrp: 'msrp', price: 'price', yourprice: 'price',
  location: 'location', ribbon: 'ribbon', flash: 'flash', featured: 'featured', stock: 'stock', instock: 'stock',
  minorder: 'minOrder', video: 'video', photos: 'photos', images: 'photos',
};
// Only the lot number and the photos are required. Every other column may be missing or empty and is filled in later.
const PALLET_REQUIRED = ['lotNumber', 'photos'];

const ITEM_COLUMNS = {
  lotnumber: 'lotNumber', lot: 'lotNumber', upc: 'upc', sku: 'upc', barcode: 'upc', description: 'description', item: 'description',
  condition: 'condition', msrp: 'msrp', unitmsrp: 'msrp', quantity: 'quantity', qty: 'quantity', photo: 'photo', image: 'photo',
};
const ITEM_REQUIRED = ['lotNumber', 'upc', 'description', 'condition', 'msrp'];

const canonical = (header) => String(header).toLowerCase().replace(/[^a-z]/g, '');
const FLAG_YES = new Set(['yes', 'y', 'true', '1', 'on']);
const FLAG_NO = new Set(['no', 'n', 'false', '0', '']);
const UPC = /^[A-Za-z0-9-]{4,24}$/;
const MONEY = /^\d{1,8}(\.\d{1,2})?$/;

// ---------- Reading the ZIP ----------

function readEntry(zipfile, entry, maxBytes) {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (error, stream) => {
      if (error) return reject(error);

      const chunks = [];
      let size = 0;

      stream.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxBytes) {
          stream.destroy();
          reject(new ImportError(`"${entry.fileName}" is bigger than allowed.`));
          return;
        }
        chunks.push(chunk);
      });
      stream.on('end', () => resolve(Buffer.concat(chunks)));
      stream.on('error', reject);
    });
  });
}

// Walks every file in the ZIP one at a time (never more than one file in memory).
async function scanZip(zipPath, onEntry) {
  const zipfile = await new Promise((resolve, reject) =>
    yauzl.open(zipPath, { lazyEntries: true, decodeStrings: true }, (error, opened) =>
      error ? reject(new ImportError('The file is not a valid ZIP file. Zip the whole folder and upload that.')) : resolve(opened),
    ),
  );

  let count = 0;
  let total = 0;

  await new Promise((resolve, reject) => {
    zipfile.on('error', (error) => reject(error instanceof ImportError ? error : new ImportError('The ZIP file is damaged.')));
    zipfile.on('end', resolve);
    zipfile.on('entry', async (entry) => {
      try {
        count += 1;
        total += entry.uncompressedSize;

        if (count > LIMITS.entries) throw new ImportError(`The folder has more than ${LIMITS.entries} files.`);
        if (total > LIMITS.uncompressedTotal) throw new ImportError('The folder is too big once unzipped (over 1 GB).');

        if (!entry.fileName.endsWith('/')) {
          const ratio = entry.uncompressedSize / Math.max(1, entry.compressedSize);
          if (ratio > 200 && entry.uncompressedSize > 10 * 1024 * 1024) throw new ImportError(`"${entry.fileName}" is not a normal file.`);
          await onEntry(entry, zipfile);
        }

        zipfile.readEntry();
      } catch (error) {
        zipfile.close();
        reject(error);
      }
    });
    zipfile.readEntry();
  });
}

// ---------- Reading a CSV file ----------

// Returns [{ line, values }] with values keyed by the standard column names. Throws ImportError for a file that cannot be used.
function readTable(text, fileName, columns, required, warnings) {
  let headerCells = [];

  try {
    headerCells = parseCsv(text, { to_line: 1, bom: true, trim: true, relax_column_count: true })[0] ?? [];
  } catch {
    throw new ImportError(`${fileName} could not be read. Save it again as a plain CSV file (comma separated).`);
  }

  const mapped = headerCells.map((cell) => columns[canonical(cell)] ?? null);
  const unknown = headerCells.filter((cell) => !columns[canonical(cell)] && cell !== '');
  const duplicate = mapped.find((key, index) => key && mapped.indexOf(key) !== index);

  if (unknown.length) warnings.push(`${fileName}: these columns are not used and were ignored: ${unknown.join(', ')}.`);
  if (duplicate) throw new ImportError(`${fileName} has the column "${duplicate}" more than once.`);

  const missing = required.filter((key) => !mapped.includes(key));
  if (missing.length) throw new ImportError(`${fileName} is missing the column(s): ${missing.join(', ')}. Use the template to see the names.`);

  let records;

  try {
    records = parseCsv(text, {
      columns: (header) => header.map((_, index) => mapped[index] ?? `__ignored_${index}`),
      bom: true,
      trim: true,
      skip_empty_lines: true,
      info: true,
      relax_column_count: false,
    });
  } catch (error) {
    throw new ImportError(`${fileName}: ${error.message.replace(/Invalid Record Length.*/, 'a row has a different number of columns than the header')}.`);
  }

  return records.map((entry) => ({ line: entry.info.lines, values: entry.record }));
}

const text = (values, key) => String(values[key] ?? '').trim();

function flagValue(value) {
  const normalized = value.toLowerCase();
  if (FLAG_YES.has(normalized)) return 'on';
  if (FLAG_NO.has(normalized)) return '';
  return null;
}

function unitMoney(value) {
  const digits = value.replace(/[$,\s]/g, '');
  return MONEY.test(digits) ? Math.round(Number(digits) * 100) : null;
}

// ---------- Building the plan (checks everything, saves nothing in the store) ----------

// One pass over the ZIP: reads the two CSV files and stages every photo into the review folder.
async function readFolder(zipPath, jobId, warnings) {
  const files = {};
  const photos = new Map();
  const folder = path.join(stagingFolder(jobId), 'photos');
  let index = 0;
  let ignored = 0;

  await fsp.mkdir(folder, { recursive: true });

  await scanZip(zipPath, async (entry, zipfile) => {
    const name = entry.fileName.replaceAll('\\', '/');
    const base = path.posix.basename(name).toLowerCase();

    if (base === 'pallets.csv' || base === 'manifest.csv') {
      if (files[base] !== undefined) throw new ImportError(`The folder contains more than one ${base}.`);
      if (entry.uncompressedSize > LIMITS.csvBytes) throw new ImportError(`${base} is bigger than 5 MB.`);
      files[base] = (await readEntry(zipfile, entry, LIMITS.csvBytes)).toString('utf8');
      return;
    }

    if (/\.(jpe?g|png|webp|gif)$/.test(base)) {
      const bytes = await readEntry(zipfile, entry, MAX_IMAGE_BYTES);
      const extension = sniffImage(bytes);

      if (!extension) {
        ignored += 1;
        return;
      }

      const relative = `photos/${index}.${extension}`;
      index += 1;
      await fsp.writeFile(path.join(stagingFolder(jobId), relative), bytes);
      photos.set(base, [...(photos.get(base) ?? []), relative]);
    }
  });

  if (ignored) warnings.push(`${ignored} file(s) with a picture extension were not photos and were ignored.`);
  return { files, photos };
}

// Builds everything the owner reviews. Problems are collected per row so they can all be fixed in one go.
export async function buildPlan(zipPath, jobId, { replaceAll = false } = {}) {
  const warnings = [];
  const errors = [];
  const problem = (where, message) => {
    if (errors.length < LIMITS.maxProblemsStored) errors.push(`${where}: ${message}`);
    else errors.truncated = true;
  };

  const { files, photos } = await readFolder(zipPath, jobId, warnings);

  if (files['pallets.csv'] === undefined) throw new ImportError('The folder needs a file called pallets.csv (one row per pallet).');

  const palletRows = readTable(files['pallets.csv'], 'pallets.csv', PALLET_COLUMNS, PALLET_REQUIRED, warnings);
  if (palletRows.length === 0) throw new ImportError('pallets.csv has no pallets in it. Add at least one row under the header.');
  if (palletRows.length > LIMITS.pallets) throw new ImportError(`Import up to ${LIMITS.pallets} pallets at a time (this folder has ${palletRows.length}).`);

  const itemRows = files['manifest.csv'] === undefined ? [] : readTable(files['manifest.csv'], 'manifest.csv', ITEM_COLUMNS, ITEM_REQUIRED, warnings);
  if (files['manifest.csv'] === undefined) warnings.push('There is no manifest.csv, so no pallet will have an item list.');
  if (itemRows.length > LIMITS.itemRows) throw new ImportError(`manifest.csv has more than ${LIMITS.itemRows} rows.`);

  const divisions = data.divisions();
  const divisionFor = (value) => {
    const wanted = value.toLowerCase();
    return divisions.find((division) => division.slug.toLowerCase() === wanted || division.name.toLowerCase() === wanted)?.slug ?? null;
  };
  const photoFor = (name, where, required) => {
    const key = path.posix.basename(name.replaceAll('\\', '/')).toLowerCase();
    const matches = photos.get(key);

    if (!matches) {
      if (required) problem(where, `the photo "${name}" is not in the folder`);
      else warnings.push(`${where}: the photo "${name}" is not in the folder, so this item will show without a picture.`);
      return null;
    }
    if (matches.length > 1) {
      problem(where, `the photo "${name}" appears more than once in the folder`);
      return null;
    }
    return matches[0];
  };

  // ----- pallets.csv -----
  const pallets = new Map();
  const blocked = new Set();
  const usedPhotos = new Set();
  const seenInFile = new Set();

  for (const { line, values } of palletRows) {
    const where = `pallets.csv line ${line}`;
    const lotNumber = text(values, 'lotNumber');
    // With "replace all", every existing pallet is removed first, so every row simply creates its pallet.
    const action = replaceAll ? 'create' : (text(values, 'action') || 'create').toLowerCase();
    const divisionText = text(values, 'division');
    const division = divisionText === '' ? 'unsorted' : divisionFor(divisionText);
    const flash = flagValue(text(values, 'flash'));
    const featured = flagValue(text(values, 'featured'));
    let rowOk = true;

    if (!LOT_NUMBER_PATTERN.test(lotNumber)) { problem(where, 'the lot number must be 1-20 letters, digits or dashes (for example 4850 or FTL-7002)'); rowOk = false; }
    if (!['create', 'update'].includes(action)) { problem(where, 'action must be create (new pallet) or update (replace an existing pallet)'); rowOk = false; }
    if (!division) { problem(where, `the category "${divisionText}" is not one of: ${divisions.filter((d) => d.slug !== 'unsorted').map((d) => d.slug).join(', ')} (or leave it empty)`); rowOk = false; }
    if (flash === null) { problem(where, 'flash must be yes or no'); rowOk = false; }
    if (featured === null) { problem(where, 'featured must be yes or no'); rowOk = false; }

    if (LOT_NUMBER_PATTERN.test(lotNumber)) {
      if (seenInFile.has(lotNumber)) { problem(where, `lot ${lotNumber} is listed twice in pallets.csv`); rowOk = false; }
      seenInFile.add(lotNumber);

      const exists = replaceAll ? false : data.lotNumberTaken(lotNumber);
      if (!replaceAll && action === 'create' && exists) { problem(where, `lot ${lotNumber} already exists in the store. To replace it, set action to update`); rowOk = false; }
      if (!replaceAll && action === 'update' && !exists) { problem(where, `lot ${lotNumber} is not in the store yet. Set action to create`); rowOk = false; }
    }

    const names = text(values, 'photos').split(';').map((name) => name.trim()).filter(Boolean);
    const photoFiles = [];
    if (names.length === 0) { problem(where, 'add at least one photo file name in the photos column (separate several with ;)'); rowOk = false; }
    if (names.length > MAX_IMAGES) { problem(where, `a pallet can have up to ${MAX_IMAGES} photos`); rowOk = false; }
    for (const name of names.slice(0, MAX_IMAGES)) {
      const relative = photoFor(name, where, true);
      if (relative) { photoFiles.push(relative); usedPhotos.add(relative); } else rowOk = false;
    }

    const input = {
      lotNumber,
      kind: (text(values, 'kind') || 'pallet').toLowerCase(),
      division: division ?? '',
      title: text(values, 'title'),
      shortTitle: text(values, 'shortTitle'),
      conditionLabel: text(values, 'conditionLabel'),
      conditionTone: (text(values, 'conditionTone') || 'amber').toLowerCase(),
      conditionGroup: text(values, 'conditionGroup').toLowerCase(),
      units: text(values, 'units'),
      pallets: text(values, 'pallets') || '1',
      msrp: text(values, 'msrp'),
      price: text(values, 'price'),
      location: text(values, 'location'),
      ribbon: text(values, 'ribbon'),
      isFlash: flash ?? '',
      isFeatured: featured ?? '',
      stock: text(values, 'stock') || '1',
      minOrder: text(values, 'minOrder') || '1',
      video: text(values, 'video'),
    };

    const { data: parsed, errors: fieldErrors } = parse(lotSchema, input);

    if (fieldErrors) {
      for (const message of Object.values(fieldErrors)) problem(where, message);
      rowOk = false;
    }

    if (!rowOk || !parsed) {
      blocked.add(lotNumber);
      continue;
    }

    pallets.set(lotNumber, { line, action, lot: parsed, photos: photoFiles, items: [], warnings: [], where });
  }

  // ----- manifest.csv -----
  for (const { line, values } of itemRows) {
    const where = `manifest.csv line ${line}`;
    const lotNumber = text(values, 'lotNumber');

    // Rows for a pallet that already has a problem are still checked, so every problem is shown in one pass.
    if (!pallets.has(lotNumber) && !blocked.has(lotNumber)) { problem(where, `lot ${lotNumber || '(empty)'} is not listed in pallets.csv`); continue; }

    const upc = text(values, 'upc');
    const description = text(values, 'description');
    const condition = text(values, 'condition');
    const msrpCents = unitMoney(text(values, 'msrp'));
    const quantityText = text(values, 'quantity');
    const quantity = quantityText === '' ? 1 : /^\d{1,5}$/.test(quantityText) ? Number(quantityText) : null;
    let rowOk = true;

    if (!UPC.test(upc)) { problem(where, `the UPC "${upc}" must be 4-24 letters or digits`); rowOk = false; }
    if (description.length < 2 || description.length > 200) { problem(where, 'the description must be 2-200 characters'); rowOk = false; }
    if (condition.length < 1 || condition.length > 40) { problem(where, 'the condition must be 1-40 characters'); rowOk = false; }
    if (msrpCents === null || msrpCents < 1) { problem(where, 'the unit MSRP must be an amount like 229.00'); rowOk = false; }
    if (quantity === null || quantity < 1 || quantity > 10000) { problem(where, 'the quantity must be a whole number from 1 to 10,000 (leave it empty for 1)'); rowOk = false; }

    const photoName = text(values, 'photo');
    const image = photoName ? photoFor(photoName, where, false) : null;
    if (image) usedPhotos.add(image);
    if (!rowOk || !pallets.has(lotNumber)) continue;

    pallets.get(lotNumber).items.push({ line, upc, description, condition, msrpCents, qty: quantity, image });
  }

  // ----- Final checks per pallet -----
  const result = [];
  let noItems = 0;
  let totalItems = 0;
  let totalUnits = 0;

  for (const [lotNumber, entry] of pallets) {
    const lines = groupManifest(entry.items).map(({ upc, description, condition, msrpCents, qty, image }) => ({ upc, description, condition, msrpCents, qty, image }));

    if (lines.length > LIMITS.maxLinesPerPallet) {
      problem(entry.where, `lot ${lotNumber} has ${lines.length} different items; a pallet can have up to ${LIMITS.maxLinesPerPallet}`);
      continue;
    }
    if (lines.length === 0) noItems += 1;

    const manifestUnits = lines.reduce((sum, line) => sum + line.qty, 0);
    if (lines.length > 0 && manifestUnits !== entry.lot.units) {
      warnings.push(`${entry.where}: lot ${lotNumber}: the items add up to ${manifestUnits} units, but the lot says ${entry.lot.units}.`);
    }

    totalItems += lines.length;
    totalUnits += manifestUnits;
    result.push({ line: entry.line, action: entry.action, lot: entry.lot, photos: entry.photos, lines });
  }

  if (noItems) warnings.push(`${noItems} pallet(s) have no items in manifest.csv, so they show without an item list.`);

  const unusedPhotos = [...new Set([...photos.values()].flat())].filter((relative) => !usedPhotos.has(relative)).length;
  if (unusedPhotos) warnings.push(`${unusedPhotos} photo(s) in the folder are not used by any pallet or item and will be ignored.`);

  // Tell the owner what is still missing (these are notes, not problems).
  const missing = (label, test, effect) => {
    const count = result.filter(test).length;
    if (count) warnings.push(`${count} pallet(s) have no ${label}${effect ? `: ${effect}` : ''}.`);
  };
  missing('price', (p) => p.lot.price === 0, 'they are shown with "Call for the price" and cannot be ordered until you add one');
  missing('category', (p) => p.lot.division === 'unsorted', 'they are kept under Unsorted and shown only in "All pallets" and search');
  missing('title', (p) => p.lot.title === '', 'the lot number is shown instead');
  missing('retail value (MSRP)', (p) => p.lot.msrp === 0, 'no retail value or discount is shown');
  missing('number of units', (p) => p.lot.units === 0);
  missing('condition', (p) => p.lot.conditionLabel === '');
  missing('location', (p) => p.lot.location === '');

  const creates = result.filter((pallet) => pallet.action === 'create').length;
  const summary = {
    replaceAll,
    removes: replaceAll ? data.lotCount() : 0,
    pallets: result.length,
    creates,
    updates: result.length - creates,
    items: totalItems,
    units: totalUnits,
    photos: usedPhotos.size,
    errors: errors.length + (errors.truncated ? 1 : 0),
    warnings: warnings.length,
  };

  return { replaceAll, summary, errors: errors.truncated ? [...errors, `…and more. Fix the first problems, then upload again.`] : errors, warnings, pallets: result };
}

// ---------- Starting a job from an upload ----------

export async function createJob({ zipPath, fileName, replaceAll = false }) {
  const jobId = crypto.randomBytes(16).toString('hex');

  try {
    const plan = await buildPlan(zipPath, jobId, { replaceAll });
    importRepository.insert({
      id: jobId,
      fileName: fileName.slice(0, 120),
      summary: plan.summary,
      plan,
      expiresAt: Date.now() + LIMITS.reviewHours * 60 * 60 * 1000,
    });
    auditRepository.log('import-review', `${fileName}: ${plan.summary.pallets} pallet(s), ${plan.summary.errors} problem(s)`, null);
    return jobId;
  } catch (error) {
    await removeStaging(jobId);
    throw error;
  }
}

export async function removeStaging(jobId) {
  await fsp.rm(stagingFolder(jobId), { recursive: true, force: true });
}

// ---------- Committing ----------

async function storeStaged(jobId, relative, created) {
  const bytes = await fsp.readFile(path.join(stagingFolder(jobId), relative));
  const url = await saveImage(bytes);

  if (!url) throw new ImportError(`The photo ${path.basename(relative)} could not be processed. Nothing was imported.`);
  created.push(url);
  return url;
}

async function runCommit(jobId, ip) {
  const job = importRepository.get(jobId);
  const plan = JSON.parse(job.plan_json);
  const created = [];

  try {
    const prepared = [];

    for (const pallet of plan.pallets) {
      const urls = [];
      for (const relative of pallet.photos) urls.push(await storeStaged(jobId, relative, created));

      const lines = [];
      for (const line of pallet.lines) {
        lines.push({ ...line, image: line.image ? await storeStaged(jobId, line.image, created) : null });
      }

      prepared.push({ ...pallet, urls, lines });
      importRepository.progress(jobId, prepared.length, plan.pallets.length);
      await new Promise((resolve) => setImmediate(resolve)); // keep serving visitors between pallets
    }

    const replaced = [];

    db.transaction(() => {
      if (plan.replaceAll) {
        // "Replace all": every existing pallet goes first, in the same transaction. If anything below fails, nothing is deleted.
        for (const row of db.prepare('SELECT image_url, gallery_json FROM lots').all()) replaced.push(row.image_url, ...JSON.parse(row.gallery_json));
        db.prepare('DELETE FROM lots').run();
      }

      for (const pallet of prepared) {
        if (pallet.action === 'create') {
          if (data.lotNumberTaken(pallet.lot.lotNumber)) {
            throw new ImportError(`Lot ${pallet.lot.lotNumber} was added to the store while this import was waiting. Nothing was imported.`);
          }
          data.createLot(pallet.lot, pallet.urls, pallet.lines);
        } else {
          const existing = data.lotByNumber(pallet.lot.lotNumber);
          if (!existing) throw new ImportError(`Lot ${pallet.lot.lotNumber} was removed while this import was waiting. Nothing was imported.`);
          replaced.push(existing.image_url, ...JSON.parse(existing.gallery_json));
          data.updateLot(existing.id, pallet.lot, pallet.urls, pallet.lines);
        }
      }
    })();

    removeUnusedUploads(replaced);
    importRepository.finish(jobId, 'committed', `Imported ${prepared.length} pallet(s).`);
    auditRepository.log('import-committed', `${job.file_name}: ${prepared.length} pallet(s), ${plan.summary.items} item(s)${plan.replaceAll ? `, ALL ${plan.summary.removes} earlier pallet(s) removed first` : ''}`, ip);
  } catch (error) {
    removeUnusedUploads(created); // none of these photos was saved to the database, so they are removed
    const message = error instanceof ImportError ? error.message : `The import failed and nothing was changed (${error.message}).`;
    importRepository.finish(jobId, 'failed', message);
    auditRepository.log('import-failed', `${job.file_name}: ${message}`, ip);
    if (!(error instanceof ImportError)) console.error('[import] commit failed', error);
  } finally {
    await removeStaging(jobId);
  }
}

// Starts writing the import in the background, so the page can show progress and the server keeps serving visitors.
export function startCommit(jobId, ip) {
  // The server enforces the rule itself: a folder with any problem is never partly imported, even if a request is forged.
  const job = importRepository.get(jobId);

  if (job?.plan_json && JSON.parse(job.plan_json).errors.length > 0) {
    throw new ImportError('This folder still has problems, so nothing was imported. Fix them and upload the folder again.');
  }

  if (!importRepository.claimForCommit(jobId)) {
    throw new ImportError('This import cannot be imported any more (it was already imported, discarded or the review expired). Upload the folder again.');
  }

  runCommit(jobId, ip).catch((error) => console.error('[import] unexpected failure', error));
}

export async function discardJob(jobId, ip) {
  const job = importRepository.get(jobId);
  if (!job) return false;

  if (importRepository.discard(jobId)) {
    await removeStaging(jobId);
    auditRepository.log('import-discarded', job.file_name, ip);
    return true;
  }

  return false;
}

// ---------- Housekeeping ----------

// Removes reviews that were never imported (after the review time), finished ones that are old, and folders left behind.
export async function sweepImports() {
  const cutoff = Date.now() - LIMITS.reviewHours * 60 * 60 * 1000;

  for (const id of importRepository.expiredOrOld(cutoff)) {
    await removeStaging(id);
    importRepository.remove(id);
  }

  for (const id of importRepository.stuckCommits(Date.now() - 30 * 60 * 1000)) {
    importRepository.finish(id, 'failed', 'The import was interrupted (the server restarted). Upload the folder again.');
    await removeStaging(id);
  }

  try {
    const cutoffFile = Date.now() - 60 * 60 * 1000;
    for (const name of await fsp.readdir(tempFolder())) {
      const file = path.join(tempFolder(), name);
      if ((await fsp.stat(file)).mtimeMs < cutoffFile) await fsp.rm(file, { force: true });
    }
  } catch {
    // no temporary folder yet
  }
}

// ---------- Templates the owner downloads ----------

export const TEMPLATES = {
  'pallets.csv': [
    'lotNumber,action,division,title,shortTitle,conditionLabel,conditionTone,conditionGroup,kind,units,pallets,msrp,price,location,stock,minOrder,ribbon,flash,featured,video,photos',
    '4850,create,tools-hardware,Example Pallet of Power Tools,Power Tools Pallet,Grade A Overstock,green,overstock,pallet,40,1,2000,900,Forest City Depot Dock A,1,1,,no,no,,pallet-front.jpg;pallet-side.jpg',
    '',
  ].join('\r\n'),
  'manifest.csv': [
    'lotNumber,upc,description,condition,msrp,quantity,photo',
    '4850,885911532014,DeWalt 20V MAX Drill Kit,Overstock,229.00,3,drill.jpg',
    '4850,027242919426,Wireless Headphones,Box Damaged,348.00,2,headphones.jpg',
    '4850,190199000000,Phone Charging Cable,Overstock,19.99,12,',
    '',
  ].join('\r\n'),
};
