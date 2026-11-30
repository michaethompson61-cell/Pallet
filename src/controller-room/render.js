import { env } from '../config/env.js';
import { paginate } from '../utils/pagination.js';
import { flash } from './security.js';

export const PER_PAGE = 20;

export function renderPage(res, view, data = {}, status = 200) {
  res.status(status).render(`controller/${view}`, { layout: 'controller/layout', title: "Controller's Room", section: '', ...data });
}

// Redirects (after a POST) with a message shown on the next page.
export function go(req, res, tone, message, to = '') {
  flash(req, tone, message);
  res.redirect(303, `/${env.controller.path}${to}`);
}

export const pageNumber = (req) => Math.max(1, Math.min(10_000, Number.parseInt(req.query.page, 10) || 1));

// Builds a paginator plus a function that makes "page N" links which keep the current filters.
export function paging(req, total) {
  const pagination = paginate({ total, page: pageNumber(req), perPage: PER_PAGE });

  const pageUrl = (page) => {
    const params = new URLSearchParams(Object.entries(req.query).filter(([key, value]) => key !== 'page' && typeof value === 'string' && value !== ''));
    if (page > 1) params.set('page', String(page));
    const query = params.toString();
    return `${req.baseUrl}${req.path === '/' ? '' : req.path}${query ? `?${query}` : ''}`;
  };

  return { pagination, pageUrl, limit: PER_PAGE, offset: pagination.offset };
}

export const cleanQuery = (value, max = 80) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
