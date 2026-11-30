import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';
import { HttpError } from '../utils/httpError.js';

function limiter({ windowMs, limit, message }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => env.NODE_ENV === 'test',
    handler: (req, res, next) => next(new HttpError(429, message)),
  });
}

const MINUTE = 60 * 1000;

export const globalLimiter = limiter({ windowMs: 15 * MINUTE, limit: env.rateLimitPer15Min, message: 'Too many requests. Please wait a few minutes.' });
export const authLimiter = limiter({ windowMs: 15 * MINUTE, limit: 10, message: 'Too many sign-in attempts. Try again in 15 minutes.' });
export const accountLimiter = limiter({ windowMs: 15 * MINUTE, limit: 10, message: 'Too many attempts. Try again in 15 minutes.' });
export const apiWriteLimiter = limiter({ windowMs: MINUTE, limit: 60, message: 'Too many actions. Please slow down.' });
export const subscribeLimiter = limiter({ windowMs: 60 * MINUTE, limit: 8, message: 'Too many sign-ups from this connection.' });
