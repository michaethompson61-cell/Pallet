// Puts an eye button inside every password box. Pressing it shows the password; pressing again hides it.
// It finds the boxes by itself (type="password", and the masked App Password box), so a new password box needs no extra code.
const EYE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF =
  '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-6.5 0-10-7-10-7a18.5 18.5 0 0 1 5.06-5.94M9.9 4.24A9.1 9.1 0 0 1 12 4c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.16 3.19M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

function addToggle(input) {
  if (input.dataset.passwordToggle) return;
  input.dataset.passwordToggle = 'ready';

  // A real password box changes its type; the masked text box (App Password) changes its masking class instead.
  const isRealPassword = input.type === 'password';

  const wrapper = document.createElement('div');
  wrapper.className = 'relative flex items-center';
  input.parentNode.insertBefore(wrapper, input);
  wrapper.append(input);
  input.classList.add('pr-12');

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'absolute inset-y-0 right-0 px-3 flex items-center text-on-surface-variant hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-secondary rounded-r';
  button.setAttribute('aria-label', 'Show password');
  button.setAttribute('aria-pressed', 'false');
  button.innerHTML = EYE;

  button.addEventListener('click', () => {
    const show = button.getAttribute('aria-pressed') !== 'true';

    if (isRealPassword) input.type = show ? 'text' : 'password';
    else input.classList.toggle('secret-input', !show);

    button.setAttribute('aria-pressed', String(show));
    button.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    button.innerHTML = show ? EYE_OFF : EYE;
    input.focus({ preventScroll: true });
  });

  wrapper.append(button);
}

export function initPasswordToggles() {
  document.querySelectorAll('input[type="password"], input[data-secret-input]').forEach(addToggle);
}
