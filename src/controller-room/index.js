import { Router } from 'express';
import { env } from '../config/env.js';
import { csrfProtection } from '../middleware/csrf.js';
import * as emails from './emails.js';
import * as bulk from './bulk.js';
import * as categories from './categories.js';
import * as intake from './intake.js';
import * as imports from './imports.js';
import { viewHelpers } from './helpers.js';
import * as misc from './misc.js';
import * as orders from './orders.js';
import * as pallets from './pallets.js';
import { go, renderPage } from './render.js';
import { CONFIRM_DELETE, CONFIRM_YES, audit, clearFailures, isLockedOut, isSignedIn, passwordMatches, recordFailure, requireConfirmation, startControllerSession } from './security.js';
import * as settings from './settings.js';
import { readMultipart } from './uploads.js';
import * as users from './users.js';

const yes = requireConfirmation(CONFIRM_YES);
const del = requireConfirmation(CONFIRM_DELETE);

// The Controller's Room: the owner-only admin area. It lives at a secret address taken from CONTROLLER_PATH,
// nothing on the public site links to it, and everything in it needs the CONTROLLER_PASSWORD.
export function createControllerRouter() {
  const base = `/${env.controller.path}`;
  const router = Router();

  // Never cached, never indexed, and never reveals its own address to other sites.
  router.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Referrer-Policy': 'no-referrer' });
    res.locals.base = base;
    Object.assign(res.locals, viewHelpers);
    res.locals.cflash = req.session.controllerFlash ?? null;
    delete req.session.controllerFlash;
    next();
  });

  // Sign-in is the only page open without a session. Anything else sends you to it.
  router.use((req, res, next) => {
    if (req.path === '/login') return next();

    if (isSignedIn(req)) {
      req.session.controller.lastSeen = Date.now();
      return next();
    }

    if (req.session.controller) {
      delete req.session.controller;
      req.session.controllerFlash = { tone: 'info', message: 'You were signed out after 30 minutes without activity.' };
    }

    res.redirect(303, `${base}/login`);
  });

  // Bulk import: the ZIP is received first (it can be large), then the security token is checked, then the handler runs.
  // This route ends the request itself, so it never reaches the photo-form parser below.
  router.post('/import', imports.receiveZip, csrfProtection, imports.upload);
  // A Facebook post: its photos come in the same form, so it is handled here, after the photo reader and the security token.
  router.post('/intake', readMultipart, csrfProtection, intake.create);

  router.use(readMultipart); // photo uploads must be read before the security token inside the form can be checked
  router.use(csrfProtection);

  // ----- Sign in / out -----
  router.get('/login', (req, res) => (isSignedIn(req) ? res.redirect(303, base) : renderPage(res, 'login', { section: 'login', title: "Sign in | Controller's Room" })));

  router.post('/login', async (req, res) => {
    const fail = (status, message) => renderPage(res, 'login', { section: 'login', title: "Sign in | Controller's Room", error: message }, status);

    if (isLockedOut(req.ip)) {
      audit(req, 'login-blocked', 'too many wrong passwords');
      return fail(429, 'Too many wrong passwords from this connection. Try again in 15 minutes.');
    }

    if (!passwordMatches(req.body?.password ?? '')) {
      recordFailure(req.ip);
      audit(req, 'login-failed', 'wrong password');
      return fail(401, 'Wrong password.');
    }

    clearFailures(req.ip);
    await startControllerSession(req);
    audit(req, 'login', 'signed in');
    res.redirect(303, base);
  });

  router.post('/logout', async (req, res) => {
    audit(req, 'logout', 'signed out');
    delete req.session.controller;
    go(req, res, 'success', 'You are signed out of the Controller\'s Room.', '/login');
  });

  // ----- Pages -----
  router.get('/', misc.dashboard);
  router.get('/activity', misc.activity);

  router.get('/pallets', pallets.list);
  router.get('/pallets/new', pallets.showNew);
  router.get('/intake', intake.page);
  router.get('/intake/:id', intake.review);
  router.post('/intake/:id/discard', yes, intake.discard);
  router.post('/bulk/:kind/delete', del, bulk.removeMany);
  router.get('/categories', categories.list);
  router.post('/categories', yes, categories.create);
  router.post('/categories/:slug', yes, categories.update);
  router.post('/categories/:slug/delete', del, categories.remove);
  router.get('/import', imports.page);
  router.get('/import/template/:name', imports.template);
  router.get('/import/:id', imports.review);
  router.get('/import/:id/photos/:name', imports.stagedPhoto);
  router.post('/import/:id/commit', imports.commit); // checks its own confirmation (DELETE when it replaces every pallet)
  router.post('/import/:id/discard', yes, imports.discard);
  router.post('/pallets', yes, pallets.create);
  router.get('/pallets/:id', pallets.showEdit);
  router.post('/pallets/:id', yes, pallets.update);
  router.post('/pallets/:id/delete', del, pallets.remove);

  router.get('/orders', orders.list);
  router.get('/orders/:orderNumber', orders.show);
  router.post('/orders/:orderNumber/status', yes, orders.changeStatus);
  router.post('/orders/:orderNumber/resend-email', yes, orders.resendEmail);
  router.post('/orders/:orderNumber/delete', del, orders.remove);

  router.get('/emails', emails.show);
  router.post('/emails/test', yes, emails.sendTest);
  router.post('/emails/verify', yes, emails.verify);
  router.post('/emails/send-pending', yes, emails.sendPending);

  router.get('/users', users.list);
  router.get('/users/:id', users.showEdit);
  router.post('/users/:id', yes, users.update);
  router.post('/users/:id/delete', del, users.remove);

  router.get('/subscribers', misc.subscribers);
  router.get('/subscribers.csv', misc.subscribersCsv);
  router.post('/subscribers/:id/delete', del, misc.removeSubscriber);

  router.get('/settings', settings.show);
  router.post('/settings/store', yes, settings.saveStore);
  router.post('/settings/mail', yes, settings.saveMail);
  router.post('/settings/freight', yes, settings.saveFreight);

  // Anything else inside the room.
  router.use((req, res) => go(req, res, 'error', 'That page does not exist.'));

  return router;
}
