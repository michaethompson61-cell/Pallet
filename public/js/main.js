// Runs on every page. Page-specific behavior lives in /js/pages/.
import { initDropdowns } from './components/dropdown.js';
import { initImageFallback } from './components/imageFallback.js';
import { initPasswordToggles } from './components/passwordToggle.js';
import { initModals } from './components/modal.js';
import { initAddToOrder } from './features/addToOrder.js';
import { initHeaderOffset } from './features/headerOffset.js';
import { initManifestModal } from './features/manifestModal.js';
import { initNewsletter } from './features/newsletter.js';
import { initQtyStepper } from './features/qtyStepper.js';

initHeaderOffset();
initPasswordToggles();
initImageFallback();
initDropdowns();
initModals();
initManifestModal();
initAddToOrder();
initQtyStepper();
initNewsletter();
