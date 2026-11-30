import { on, qs, qsa } from '../core/dom.js';
import { fetchHtml } from '../core/http.js';

const ACTIVE = ['bg-primary', 'text-white'];
const INACTIVE = ['bg-surface-container', 'text-on-surface', 'hover:bg-surface-container-high', 'transition-colors'];

// Home page chips: All Lots / Overstock Only / Truckloads.
export function initFeaturedFilter() {
  const grid = qs('[data-featured-grid]');

  on(document, 'click', '[data-featured-filter]', async (event, chip) => {
    qsa('[data-featured-filter]').forEach((other) => {
      const isActive = other === chip;
      other.classList.remove(...(isActive ? INACTIVE : ACTIVE));
      other.classList.add(...(isActive ? ACTIVE : INACTIVE));
      other.setAttribute('aria-pressed', String(isActive));
    });

    grid.classList.add('is-loading');

    try {
      const condition = chip.dataset.featuredFilter;
      grid.innerHTML = await fetchHtml(`/partials/featured-lots${condition ? `?condition=${encodeURIComponent(condition)}` : ''}`);
    } finally {
      grid.classList.remove('is-loading');
    }
  });
}
