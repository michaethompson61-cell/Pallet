import { initTabs } from '../components/tabs.js';
import { showToast } from '../components/toast.js';
import { qs } from '../core/dom.js';
import { api } from '../core/http.js';

const ZIP = /^\d{5}$/;

function initFreightEstimator() {
  const form = qs('#freight-form');
  const result = qs('#freight-result');
  const error = qs('#freight-error');

  const readInputs = () => ({
    zip: form.elements.zip.value.trim(),
    pallets: Number(form.elements.pallets.value),
    access: form.elements.access.value,
  });

  const showError = (message) => {
    error.textContent = message;
    error.classList.toggle('hidden', message === '');
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const inputs = readInputs();

    if (!ZIP.test(inputs.zip)) {
      result.classList.add('hidden');
      showError('Please enter a valid 5-digit destination Zip Code.');
      return;
    }

    showError('');

    try {
      const { quote } = await api.post('/api/freight/quote', inputs);
      qs('#quote-service').textContent = quote.service;
      qs('#quote-details').textContent = `${quote.details} | Estimated Carrier Transit: ${quote.transit}`;
      qs('#quote-price').textContent = quote.price;
      result.classList.remove('hidden');
    } catch (failure) {
      result.classList.add('hidden');
      showError(failure.message);
    }
  });

  qs('#freight-lock').addEventListener('click', async () => {
    try {
      const { message } = await api.post('/api/freight/lock', readInputs());
      showToast('Freight Rate Applied', message);
    } catch (failure) {
      showToast('Could not lock rate', failure.message);
    }
  });
}

function lotRow(lot) {
  const row = document.createElement('div');
  row.className = 'flex flex-wrap items-center justify-between gap-3';

  const text = document.createElement('span');
  text.className = 'text-on-surface';
  const label = document.createElement('strong');
  label.textContent = lot.badgeLabel;
  text.append(label, ` - ${lot.title} (${lot.units.toLocaleString('en-US')} units, ${lot.location})`);

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'text-secondary font-bold hover:underline';
  button.dataset.openManifest = '';
  button.dataset.manifestUrl = lot.manifestPreviewUrl;
  button.textContent = `View Complete ${lot.units.toLocaleString('en-US')}-Item Manifest →`;

  row.append(text, button);
  return row;
}

function initManifestSearch() {
  const form = qs('#manifest-search-form');
  const preview = qs('#lookup-preview');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const query = form.elements.q.value.trim();

    if (query === '') {
      preview.textContent = 'Please enter a search query or lot number.';
      return;
    }

    try {
      const result = await api.get(`/api/manifests/search?q=${encodeURIComponent(query)}`);
      preview.replaceChildren();

      if (result.lots.length === 0) {
        preview.textContent = `No itemized lots match "${query}" yet. Unlisted gaylord lots may be on our Forest City staging floor. Call Jeff at ${result.contact.phoneDisplay} for immediate unmanifested pricing.`;
        return;
      }

      preview.className = `${preview.className} space-y-2`;
      preview.append(...result.lots.map(lotRow));
    } catch (failure) {
      preview.textContent = failure.message;
    }
  });
}

// Freight estimator and manifest & SKU search. Used on the home page and the freight quotes page.
export function initToolsWidget() {
  initTabs(qs('#freight-calc'));
  initFreightEstimator();
  initManifestSearch();
}
