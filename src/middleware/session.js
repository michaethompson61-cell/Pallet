import session from 'express-session';
import { env } from '../config/env.js';
import { SqliteSessionStore } from '../repositories/sessionStore.js';

// "__Host-" cookies must be Secure, so the prefix is only used in production (HTTPS).
export const SESSION_COOKIE = env.isProduction ? '__Host-sid' : 'sid';

export const sessionMiddleware = session({
  name: SESSION_COOKIE,
  secret: env.SESSION_SECRET,
  store: new SqliteSessionStore(),
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProduction,
    maxAge: 8 * 60 * 60 * 1000,
  },
});
