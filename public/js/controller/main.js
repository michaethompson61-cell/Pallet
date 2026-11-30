// Controller's Room scripts: the "are you sure?" step and the photo manager.
import { initPasswordToggles } from '../components/passwordToggle.js';
import { initBulk } from './bulk.js';
import { initConfirm } from './confirm.js';
import { initImageManager } from './imageManager.js';
import { initOrderStatus } from './orderStatus.js';

// If this browser cannot hide the characters of a text box, use a normal password box instead.
if (!CSS.supports('-webkit-text-security', 'disc')) {
  document.querySelectorAll('[data-secret-input]').forEach((input) => { input.type = 'password'; });
}

initPasswordToggles(); // after the check above, so a browser that cannot mask a text box gets a real password box first
initConfirm();
initBulk();
initImageManager();
initOrderStatus();

// Photos that fail to load show the placeholder instead of a broken icon.
document.addEventListener('error', (event) => {
  const image = event.target;

  if (image instanceof HTMLImageElement && image.dataset.fallback && !image.dataset.fallbackUsed) {
    image.dataset.fallbackUsed = 'true';
    image.src = image.dataset.fallback;
  }
}, true);
