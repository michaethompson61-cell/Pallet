import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import * as importRepository from '../repositories/importRepository.js';
import * as importService from './importService.js';
import { LIMITS, ImportError, TEMPLATES, discardJob, startCommit, stagingFolder, tempFolder } from './importService.js';
import { go, renderPage } from './render.js';
import { audit } from './security.js';

// The ZIP is written to disk (not memory) because folders can be large. Only the owner can reach this route.
const zipUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, callback) => {
      fs.mkdirSync(tempFolder(), { recursive: true });
      callback(null, tempFolder());
    },
    filename: (req, file, callback) => callback(null, `${Date.now()}-${Math.random().toString(36).slice(2)}.zip`),
  }),
  limits: { fileSize: LIMITS.zipBytes, files: 1, fields: 20 },
});

// Runs before the normal form parser: it reads the ZIP, then the security token, then the handler.
export function receiveZip(req, res, next) {
  zipUpload.single('bundle')(req, res, (error) => {
    if (!error) return next();

    const message = error.code === 'LIMIT_FILE_SIZE' ? `The folder is bigger than ${LIMITS.zipBytes / 1024 / 1024} MB. Split it into smaller folders.` : 'The file could not be received. Try again.';
    go(req, res, 'error', message, '/import');
  });
}

const deleteUpload = (file) => {
  if (file?.path) fs.promises.rm(file.path, { force: true }).catch(() => {});
};

const reviewPath = (id) => `/import/${id}`;

export function page(req, res) {
  renderPage(res, 'import/index', {
    section: 'pallets',
    title: "Import pallets | Controller's Room",
    recent: importRepository.recent().map((job) => ({ ...job, summary: JSON.parse(job.summary_json) })),
    limits: LIMITS,
  });
}

export async function upload(req, res) {
  const file = req.file;

  if (!file) {
    return go(req, res, 'error', 'Choose the ZIP file of your folder first.', '/import');
  }

  try {
    const replaceAll = req.body.replaceAll === 'on';
    const jobId = await importService.createJob({ zipPath: file.path, fileName: file.originalname, replaceAll });
    audit(req, 'import-review-started', `${file.originalname}${replaceAll ? ' (replace all pallets)' : ''}`);
    go(req, res, 'info', 'The folder was checked. Nothing is saved yet: review the list below, then press Import.', reviewPath(jobId));
  } catch (error) {
    if (error instanceof ImportError) {
      go(req, res, 'error', error.message, '/import');
    } else {
      console.error('[import] could not read the folder', error);
      go(req, res, 'error', 'The folder could not be read. Make sure it is a ZIP file of the folder and try again.', '/import');
    }
  } finally {
    deleteUpload(file);
  }
}

export function review(req, res, next) {
  const job = /^[a-f0-9]{32}$/.test(req.params.id) ? importRepository.get(req.params.id) : null;

  if (!job) {
    return go(req, res, 'error', 'That import was not found. It may have been removed after its review expired.', '/import');
  }

  const plan = job.plan_json ? JSON.parse(job.plan_json) : null;
  const expired = job.status === 'ready' && job.expires_at < Date.now();

  renderPage(res, 'import/review', {
    section: 'pallets',
    title: "Review import | Controller's Room",
    job,
    summary: JSON.parse(job.summary_json),
    plan,
    expired,
    refreshSeconds: job.status === 'committing' ? 2 : null,
    percent: job.total > 0 ? Math.round((job.progress / job.total) * 100) : 0,
  });
}

// A photo from the review folder (only the owner can see these; they are not public).
export function stagedPhoto(req, res) {
  const { id, name } = req.params;

  if (!/^[a-f0-9]{32}$/.test(id) || !/^\d{1,6}\.(jpg|png|webp|gif)$/.test(name)) {
    return res.status(404).end();
  }

  const job = importRepository.get(id);
  if (!job || !['ready', 'committing', 'failed'].includes(job.status)) {
    return res.status(404).end();
  }

  const file = path.join(stagingFolder(id), 'photos', name);

  if (!fs.existsSync(file)) {
    return res.status(404).end();
  }

  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  res.type(path.extname(name).slice(1) === 'jpg' ? 'image/jpeg' : `image/${path.extname(name).slice(1)}`);
  res.sendFile(file);
}

export function commit(req, res) {
  const job = /^[a-f0-9]{32}$/.test(req.params.id) ? importRepository.get(req.params.id) : null;

  if (!job) {
    return go(req, res, 'error', 'That import was not found.', '/import');
  }

  // Replacing every pallet is irreversible, so it needs the word DELETE; a normal import needs only a yes.
  const replacesAll = Boolean(job.plan_json && JSON.parse(job.plan_json).replaceAll);
  if (req.body.confirm !== (replacesAll ? 'DELETE' : 'yes')) {
    return go(req, res, 'error', 'Not imported: the action was not confirmed. Nothing was changed.', reviewPath(job.id));
  }

  try {
    startCommit(job.id, req.ip);
    audit(req, 'import-commit-started', `${job.file_name}`);
    go(req, res, 'info', 'Importing now. This page updates by itself until it is finished.', reviewPath(job.id));
  } catch (error) {
    go(req, res, 'error', error.message, reviewPath(job.id));
  }
}

export async function discard(req, res) {
  const job = /^[a-f0-9]{32}$/.test(req.params.id) ? importRepository.get(req.params.id) : null;

  if (!job) {
    return go(req, res, 'error', 'That import was not found.', '/import');
  }

  const done = await discardJob(job.id, req.ip);
  go(req, res, done ? 'success' : 'error', done ? 'The import was discarded. Nothing was saved.' : 'This import cannot be discarded now.', done ? '/import' : reviewPath(job.id));
}

export function template(req, res) {
  const body = TEMPLATES[req.params.name];

  if (!body) {
    return res.status(404).end();
  }

  res.type('text/csv').attachment(req.params.name);
  res.send(body);
}

