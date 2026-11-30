import { on, qs, qsa } from '../core/dom.js';

// Clicking a thumbnail swaps the large photo and its "full size" link.
export function initLotGallery() {
  const main = qs('[data-gallery-main]');
  const fullLink = qs('[data-gallery-full]');

  on(document, 'click', '[data-gallery-thumb]', (event, thumb) => {
    main.src = thumb.dataset.large;
    main.dataset.fallbackApplied = '';
    fullLink.href = thumb.dataset.full;

    qsa('[data-gallery-thumb]').forEach((other) => {
      other.classList.toggle('border-secondary', other === thumb);
      other.classList.toggle('border-border-grid', other !== thumb);
    });
  });
}
