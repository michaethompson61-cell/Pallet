import crypto from 'node:crypto';
import { HttpError } from '../utils/httpError.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const sameToken = (supplied, expected) => {
  const a = Buffer.from(String(supplied));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// Every request that changes data must carry the session's secret token:
// forms send it as the hidden "_csrf" field, fetch() sends the "X-CSRF-Token" header.
export function csrfProtection(req, res, next) {
  req.session.csrfToken ??= crypto.randomBytes(32).toString('hex');
  res.locals.csrfToken = req.session.csrfToken;

  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  const supplied = req.get('x-csrf-token') ?? req.body?._csrf ?? '';

  if (!sameToken(supplied, req.session.csrfToken)) {
    return next(new HttpError(403, 'Your security token expired. Refresh the page and try again.'));
  }

  next();
}
