import { qs } from '../core/dom.js';

let controller;

// Fetches a page and replaces ONE region of the current page with the same region from the response.
// The server stays the only place that builds HTML. Older in-flight requests are cancelled.
export async function swapRegion(url, selector, { push = true } = {}) {
  const region = qs(selector);
  controller?.abort();
  controller = new AbortController();

  region.classList.add('is-loading');

  try {
    const response = await fetch(url, { headers: { Accept: 'text/html' }, credentials: 'same-origin', signal: controller.signal });

    if (!response.ok) throw new Error(`Request failed (${response.status})`);

    const next = new DOMParser().parseFromString(await response.text(), 'text/html').querySelector(selector);

    if (!next) throw new Error('Region missing in response');

    region.innerHTML = next.innerHTML;

    if (push) history.pushState({}, '', url);
  } catch (error) {
    if (error.name !== 'AbortError') {
      window.location.assign(url); // fall back to a normal page load
    }
  } finally {
    region.classList.remove('is-loading');
  }
}
