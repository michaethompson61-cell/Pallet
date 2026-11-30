import { closeModal, openModal } from '../components/modal.js';
import { on, qs } from '../core/dom.js';
import { fetchHtml } from '../core/http.js';

// Any element with [data-open-manifest] and [data-manifest-url] opens the manifest preview dialog.
export function initManifestModal() {
  const modal = qs('#manifest-modal');
  const panel = qs('[data-modal-panel]', modal);

  on(document, 'click', '[data-open-manifest]', async (event, trigger) => {
    const url = trigger.dataset.manifestUrl;
    if (!url) return;

    panel.textContent = 'Loading manifest...';
    openModal(modal);

    try {
      panel.innerHTML = await fetchHtml(url);
      qs('[data-modal-close]', panel)?.focus();
    } catch {
      panel.textContent = 'This manifest could not be loaded. Please try again.';
      setTimeout(closeModal, 2500);
    }
  });
}
