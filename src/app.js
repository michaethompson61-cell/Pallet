import path from 'node:path';
import compression from 'compression';
import express from 'express';
import expressLayouts from 'express-ejs-layouts';
import helmet from 'helmet';
import morgan from 'morgan';
import { env, rootDir } from './config/env.js';
import { createControllerRouter } from './controller-room/index.js';
import { helmetOptions } from './config/security.js';
import { csrfProtection } from './middleware/csrf.js';
import { errorHandler, notFound } from './middleware/errorHandlers.js';
import { globalLimiter } from './middleware/rateLimiters.js';
import { sessionMiddleware } from './middleware/session.js';
import { viewLocals } from './middleware/viewLocals.js';
import routes from './routes/index.js';
import './services/settingsService.js'; // applies the settings saved in the Controller's Room

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);

  app.set('view engine', 'ejs');
  app.set('views', path.join(rootDir, 'src/views'));
  app.set('layout', 'layout');
  app.use(expressLayouts);

  // Order matters: security headers and static files first, then body parsing, session, view data, CSRF, routes.
  // (View data comes before CSRF so a rejected request can still render a proper error page.)
  app.use(helmet(helmetOptions));
  app.use(compression());

  if (env.NODE_ENV !== 'test') {
    app.use(morgan(env.isProduction ? 'combined' : 'dev'));
  }

  app.use(express.static(path.join(rootDir, 'public'), { index: false, maxAge: env.isProduction ? '7d' : 0 }));
  // Photos uploaded in the Controller's Room. File names are random and never change, so browsers can keep them.
  app.use('/uploads', express.static(env.uploadDir, { index: false, dotfiles: 'ignore', maxAge: env.isProduction ? '30d' : 0, immutable: env.isProduction }));
  app.get('/healthz', (req, res) => res.json({ status: 'ok' }));

  app.use(globalLimiter);
  app.use(express.urlencoded({ extended: false, limit: '20kb' }));
  app.use(express.json({ limit: '20kb' }));

  app.use(sessionMiddleware);
  app.use(viewLocals);
  // The Controller's Room is mounted at its secret address, before the shop's own CSRF check (it has its own, run after photo uploads are read).
  if (env.controller.enabled) {
    app.use(`/${env.controller.path}`, createControllerRouter());
  }

  app.use(csrfProtection);
  app.use(routes);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
