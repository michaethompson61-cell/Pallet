import { HttpError } from '../utils/httpError.js';

export function notFound(req, res, next) {
  next(new HttpError(404, 'We could not find that page.'));
}

// Turns library errors (bad JSON, oversized body) into friendly HttpErrors.
function normalize(error) {
  if (error instanceof HttpError) return error;
  if (error.type === 'entity.too.large') return new HttpError(413, 'That request is too large.');
  if (error.type === 'entity.parse.failed') return new HttpError(400, 'That request could not be read.');
  return error;
}

const wantsJson = (req) => req.originalUrl.startsWith('/api/') || req.get('accept')?.includes('application/json');

export function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  const known = normalize(error);
  const status = known instanceof HttpError ? known.status : 500;
  const message = status >= 500 ? 'Something went wrong on our side. Please try again in a moment.' : known.message;

  if (status >= 500) {
    console.error(error);
  }

  if (wantsJson(req)) {
    return res.status(status).json({ ok: false, message, fields: known.fields ?? undefined });
  }

  res.status(status).render(status === 404 ? 'errors/404' : 'errors/error', { title: `${status} | Jeff's Mega Store`, status, message }, (renderError, html) => {
    if (renderError) {
      console.error(renderError);
      return res.type('text').send(`${status} - ${message}`);
    }
    res.send(html);
  });
}
