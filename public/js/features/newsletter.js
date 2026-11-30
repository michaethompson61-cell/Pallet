import { qs } from '../core/dom.js';
import { api } from '../core/http.js';
import { showToast } from '../components/toast.js';

// Footer "VIP Pallet Drops" sign-up.
export function initNewsletter() {
  const form = qs('#subscribe-form');
  if (!form) return;

  const status = qs('#subscribe-status', form);

  const say = (message) => {
    status.textContent = message;
    status.classList.remove('hidden');
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = form.elements.email.value.trim();

    if (!form.elements.email.checkValidity() || email === '') {
      say('Please enter a valid business email.');
      return;
    }

    try {
      const result = await api.post('/api/subscribers', { email });
      say(result.message);
      form.reset();
      showToast('Subscribed', result.message);
    } catch (error) {
      say(error.message);
    }
  });
}
