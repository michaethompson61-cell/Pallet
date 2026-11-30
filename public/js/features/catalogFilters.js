import { debounce, qs } from '../core/dom.js';
import { swapRegion } from './swapRegion.js';

const RESULTS = '[data-catalog-results]';

const urlFor = (form) => {
  const params = new URLSearchParams();

  for (const [key, value] of new FormData(form)) {
    if (value !== '' && !(key === 'sort' && value === 'featured')) params.set(key, value);
  }

  const text = params.toString();
  return `${new URL(form.action).pathname}${text ? `?${text}` : ''}`;
};

function initFilterDrawer() {
  const rail = qs('#filter-rail');
  const overlay = qs('[data-filter-overlay]');

  const setOpen = (isOpen) => {
    rail.classList.toggle('-translate-x-full', !isOpen);
    overlay.classList.toggle('hidden', !isOpen);
    document.body.classList.toggle('overflow-hidden', isOpen);
  };

  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-filter-open]')) setOpen(true);
    if (event.target.closest('[data-filter-close]') || event.target === overlay) setOpen(false);
  });

  return () => setOpen(false);
}

// Filters, sorting and pagination update the results without a full reload. The URL still changes,
// so the back button and shared links keep working.
export function initCatalogFilters() {
  const form = qs('[data-catalog-form]');
  const closeDrawer = initFilterDrawer();
  const apply = () => swapRegion(urlFor(form), RESULTS);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    closeDrawer();
    apply();
  });

  const applyLater = debounce(apply, 400);

  document.addEventListener('change', (event) => {
    if (event.target.form !== form) return;
    if (event.target.type === 'number') return applyLater();
    apply();
  });

  document.addEventListener('input', (event) => {
    if (event.target.form === form && event.target.type === 'number') applyLater();
  });

  qs(RESULTS).addEventListener('click', (event) => {
    const link = event.target.closest('nav[aria-label="Pages"] a');
    if (!link) return;

    event.preventDefault();
    swapRegion(link.getAttribute('href'), RESULTS).then(() => qs(RESULTS).scrollIntoView({ block: 'start' }));
  });

  window.addEventListener('popstate', () => swapRegion(location.pathname + location.search, RESULTS, { push: false }));
}
