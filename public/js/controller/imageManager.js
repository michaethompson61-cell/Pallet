// Photo manager on the pallet form: remove existing photos, choose the main one, preview new uploads.
const MAX_BYTES = 6 * 1024 * 1024;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export function initImageManager() {
  const root = document.querySelector('[data-image-manager]');

  if (!root) return;

  const list = root.querySelector('[data-image-list]');
  const empty = root.querySelector('[data-no-images]');
  const input = root.querySelector('[data-file-input]');
  const error = root.querySelector('[data-file-error]');
  const previews = root.querySelector('[data-new-previews]');
  const max = Number(root.dataset.max);

  const items = () => [...list.querySelectorAll('[data-image-item]')];
  const showError = (message) => { error.textContent = message; error.classList.toggle('hidden', !message); };

  const refresh = () => {
    empty.classList.toggle('hidden', items().length > 0 || previews.children.length > 0);
    const radios = [...root.querySelectorAll('input[name="mainImage"]')];
    if (radios.length && !radios.some((radio) => radio.checked)) radios[0].checked = true;
  };

  list.addEventListener('click', (event) => {
    if (event.target.closest('[data-remove-image]')) {
      event.target.closest('[data-image-item]').remove();
      refresh();
    }
  });

  input.addEventListener('change', () => {
    previews.replaceChildren();
    showError('');

    const files = [...input.files];

    if (files.length + items().length > max) {
      input.value = '';
      return showError(`A pallet can have up to ${max} photos. Remove some first.`);
    }

    const bad = files.find((file) => !TYPES.has(file.type) || file.size > MAX_BYTES);

    if (bad) {
      input.value = '';
      return showError(`"${bad.name}" is not a JPG, PNG, WebP or GIF under 6 MB.`);
    }

    files.forEach((file, index) => {
      const reader = new FileReader();
      reader.onload = () => {
        const li = document.createElement('li');
        li.className = 'border border-border-grid rounded p-2 space-y-1 bg-surface-subtle';
        li.innerHTML = `<img alt="" class="w-full h-20 object-cover rounded" /><label class="flex items-center gap-1 font-label-sm text-label-sm font-semibold"><input type="radio" name="mainImage" class="accent-secondary" /> Main</label><p class="font-label-sm text-label-sm text-on-surface-variant truncate"></p>`;
        li.querySelector('img').src = reader.result; // a data: address (blob: is not allowed by the page's security policy)
        li.querySelector('input').value = `new:${index}`;
        li.querySelector('p').textContent = `New: ${file.name}`;
        previews.append(li);
        refresh();
      };
      reader.readAsDataURL(file);
    });

    refresh();
  });

  refresh();
}
