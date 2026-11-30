import { db } from '../database/index.js';

const now = () => Date.now();

export function insert({ id, fileName, summary, plan, expiresAt }) {
  db.prepare(`
    INSERT INTO import_jobs (id, status, file_name, summary_json, plan_json, progress, total, created_at, expires_at)
    VALUES (?, 'ready', ?, ?, ?, 0, 0, ?, ?)
  `).run(id, fileName, JSON.stringify(summary), JSON.stringify(plan), now(), expiresAt);
}

export const get = (id) => db.prepare('SELECT * FROM import_jobs WHERE id = ?').get(id) ?? null;

export const recent = (limit = 8) => db.prepare('SELECT id, status, file_name, summary_json, created_at, message FROM import_jobs ORDER BY created_at DESC LIMIT ?').all(limit);

// Only one caller can start a commit: the status must still be "ready" and the review must not have expired.
export function claimForCommit(id) {
  return db.prepare("UPDATE import_jobs SET status = 'committing', progress = 0 WHERE id = ? AND status = 'ready' AND expires_at > ?").run(id, now()).changes === 1;
}

export const progress = (id, done, total) => db.prepare('UPDATE import_jobs SET progress = ?, total = ? WHERE id = ?').run(done, total, id);

// Ends a job. The plan is removed as soon as it is no longer needed.
export function finish(id, status, message) {
  db.prepare('UPDATE import_jobs SET status = ?, message = ?, plan_json = NULL WHERE id = ?').run(status, message, id);
}

export function discard(id) {
  return db.prepare("UPDATE import_jobs SET status = 'discarded', message = 'Discarded before import.', plan_json = NULL WHERE id = ? AND status IN ('ready', 'failed')").run(id).changes === 1;
}

export const expiredOrOld = (cutoff) => db.prepare("SELECT id FROM import_jobs WHERE created_at < ? AND status != 'committing'").all(cutoff).map((row) => row.id);
export const stuckCommits = (cutoff) => db.prepare("SELECT id FROM import_jobs WHERE status = 'committing' AND created_at < ?").all(cutoff).map((row) => row.id);
export const remove = (id) => db.prepare('DELETE FROM import_jobs WHERE id = ?').run(id);
