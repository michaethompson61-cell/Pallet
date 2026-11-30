import { qsa } from '../core/dom.js';

function useFallback(image) {
  const fallback = image.dataset.fallback;

  if (fallback && !image.dataset.fallbackApplied) {
    image.dataset.fallbackApplied = 'true';
    image.src = fallback;
  }
}

// A dead image link (remote photos can disappear) shows a neutral placeholder instead of a broken icon.
export function initImageFallback() {
  document.addEventListener('error', (event) => {
    if (event.target instanceof HTMLImageElement) {
      useFallback(event.target);
    }
  }, true);

  qsa('img[data-fallback]').forEach((image) => {
    if (image.complete && image.naturalWidth === 0) {
      useFallback(image);
    }
  });
}
