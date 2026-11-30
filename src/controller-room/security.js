import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { db } from '../database/index.js';
import * as auditRepository from '../repositories/auditRepository.js';

export const IDLE_LIMIT_MS = 30 * 60 * 1000;
const MAX_FAILURES = 8;
const LOCK_WINDOW_MS = 15 * 60 * 1000;

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest();

export const passwordMatches = (input) => crypto.timingSafeEqual(sha256(input), sha256(env.controller.password));

// ---------- Brute-force protection: too many wrong passwords from one address locks it out for 15 minutes ----------
// The counts live in the database, so every server process shares them.

export function isLockedOut(ip) {
  const row = db.prepare('SELECT count, since FROM login_failures WHERE ip = ?').get(ip);

  if (!row) return false;
  if (Date.now() - row.since > LOCK_WINDOW_MS) {
    db.prepare('DELETE FROM login_failures WHERE ip = ?').run(ip);
    return false;
  }

  return row.count >= MAX_FAILURES;
}

export function recordFailure(ip) {
  const now = Date.now();
  db.prepare(`
    INSERT INTO login_failures (ip, count, since) VALUES (?, 1, ?)
    ON CONFLICT (ip) DO UPDATE SET
      count = CASE WHEN login_failures.since < ? THEN 1 ELSE login_failures.count + 1 END,
      since = CASE WHEN login_failures.since < ? THEN ? ELSE login_failures.since END
  `).run(ip, now, now - LOCK_WINDOW_MS, now - LOCK_WINDOW_MS, now);
}

export const clearFailures = (ip) => db.prepare('DELETE FROM login_failures WHERE ip = ?').run(ip);

// ---------- Session ----------

export const promisifySession = (req, method) => new Promise((resolve, reject) => req.session[method]((error) => (error ? reject(error) : resolve())));

// Fresh session id on sign-in (blocks session fixation). The browser's shop login and cart are carried over.
export async function startControllerSession(req) {
  const { userId, cart } = req.session;
  await promisifySession(req, 'regenerate');
  if (userId) req.session.userId = userId;
  if (cart) req.session.cart = cart;
  req.session.controller = { signedInAt: Date.now(), lastSeen: Date.now() };
  await promisifySession(req, 'save');
}

export const isSignedIn = (req) => {
  const state = req.session.controller;
  return Boolean(state) && Date.now() - state.lastSeen <= IDLE_LIMIT_MS;
};

// ---------- Messages shown after an action ----------

export function flash(req, tone, message) {
  req.session.controllerFlash = { tone, message };
}

export function audit(req, action, detail = '') {
  try {
    auditRepository.log(action, detail, req.ip);
  } catch (error) {
    console.error('[controller-room] could not write the activity log', error);
  }
}

// ---------- Confirmation: every change needs an explicit "yes", every delete needs the word DELETE ----------

export const CONFIRM_YES = 'yes';
export const CONFIRM_DELETE = 'DELETE';

export function requireConfirmation(word = CONFIRM_YES) {
  return (req, res, next) => {
    if (req.body?.confirm === word) {
      return next();
    }

    flash(req, 'error', word === CONFIRM_DELETE ? 'Not deleted: the action was not confirmed. Nothing was changed.' : 'Not saved: the action was not confirmed. Nothing was changed.');
    res.redirect(303, backTo(req));
  };
}

// Back to the page the form was on (only ever inside the Controller's Room).
export function backTo(req) {
  const base = `/${env.controller.path}`;

  try {
    const { pathname, search } = new URL(req.get('referer') ?? '', 'http://local');
    if (pathname === base || pathname.startsWith(`${base}/`)) return pathname + search;
  } catch {
    // fall through
  }

  return base;
}
