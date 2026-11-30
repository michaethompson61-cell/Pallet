// Keeps --header-offset equal to the fixed header's real height, so the page starts exactly under it
// (no gap, no overlap) even if text wraps or the browser's font size is changed.
export function initHeaderOffset() {
  const header = document.querySelector('body > header');

  if (!header) {
    return;
  }

  const sync = () => {
    document.documentElement.style.setProperty('--header-offset', `${header.getBoundingClientRect().height}px`);
  };

  sync();

  if ('ResizeObserver' in window) {
    new ResizeObserver(sync).observe(header);
  } else {
    window.addEventListener('resize', sync);
  }
}
