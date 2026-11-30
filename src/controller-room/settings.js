import * as orderEmailService from '../services/orderEmailService.js';
import * as settingsService from '../services/settingsService.js';
import { go, renderPage } from './render.js';
import { audit } from './security.js';
import { freightSchema, mailSchema, parse, storeSchema } from './validators.js';

function renderSettings(res, extra = {}, status = 200) {
  renderPage(res, 'settings', {
    section: 'settings',
    title: "Settings | Controller's Room",
    store: settingsService.getStore(),
    mail: settingsService.getMail(),
    freight: settingsService.getFreight(),
    errors: {},
    values: {},
    activeForm: '',
    ...extra,
  }, status);
}

export const show = (req, res) => renderSettings(res);

export function saveStore(req, res) {
  const { data, errors } = parse(storeSchema, req.body);

  if (errors) return renderSettings(res, { errors, values: req.body, activeForm: 'store' }, 422);

  settingsService.saveStore(data);
  audit(req, 'settings-store', `${data.name}, ${data.phoneDisplay}`);
  go(req, res, 'success', 'Store details were saved. Every page now shows them.', '/settings');
}

export async function saveMail(req, res) {
  const { data, errors } = parse(mailSchema, req.body);

  if (errors) return renderSettings(res, { errors, values: { ...req.body, password: '' }, activeForm: 'mail' }, 422);

  if (!data.user && data.password) {
    return renderSettings(res, { errors: { user: 'Enter the email account that sends the messages (for Gmail: the full Gmail address).' }, values: { ...req.body, password: '' }, activeForm: 'mail' }, 422);
  }

  // A saved password belongs to one account. Switching the account without typing its password would send the old
  // account's password to the new one, which the mail server rejects. Refuse that, so it cannot happen silently.
  if (data.user && settingsService.accountChanged(data.user) && !data.password) {
    return renderSettings(res, { errors: { password: 'You changed the sending account, so type the password for this new account too. The old account\'s password cannot be reused.' }, values: { ...req.body, password: '' }, activeForm: 'mail' }, 422);
  }

  settingsService.saveMail(data);
  audit(req, 'settings-mail', `to ${data.notifyTo} via ${data.host}:${data.port} as ${data.user || '(unchanged)'}${data.password ? ', new password' : ''}${data.clearPassword ? ', password removed' : ''}`);

  // Check the login straight away, so a wrong password shows up now, with an explanation, and not on the first customer order.
  if (!orderEmailService.isConfigured()) {
    return go(req, res, 'info', 'Email settings were saved, but no sending account and password are set yet, so no emails can be sent.', '/settings');
  }

  const check = await orderEmailService.verifyConnection();
  audit(req, 'email-verify', `after saving: ${check.ok ? 'ok' : 'failed'}`);
  go(req, res, check.ok ? 'success' : 'error', check.ok ? `Email settings were saved and the login works. ${check.message}` : `Email settings were saved, but the login was REJECTED. ${check.message}`, '/settings');
}

export function saveFreight(req, res) {
  const current = settingsService.getFreight();
  const list = (value) => [].concat(value ?? []);
  const input = { transit: req.body.transit, palletLabel: list(req.body.palletLabel), palletRate: list(req.body.palletRate), accessLabel: list(req.body.accessLabel), accessFee: list(req.body.accessFee) };
  const { data, errors } = parse(freightSchema, input);

  const wrongShape = data && (data.palletLabel.length !== current.palletOptions.length || data.palletRate.length !== current.palletOptions.length || data.accessLabel.length !== current.accessOptions.length || data.accessFee.length !== current.accessOptions.length);

  if (errors || wrongShape) return renderSettings(res, { errors: errors ?? { transit: 'The form was incomplete. Reload the page and try again.' }, values: req.body, activeForm: 'freight' }, 422);

  settingsService.saveFreight({
    transit: data.transit,
    palletOptions: current.palletOptions.map((option, index) => ({ value: option.value, label: data.palletLabel[index], rate: data.palletRate[index] })),
    accessOptions: current.accessOptions.map((option, index) => ({ value: option.value, label: data.accessLabel[index], fee: data.accessFee[index] })),
  });
  audit(req, 'settings-freight', `rates: ${data.palletRate.join('/')}; fees: ${data.accessFee.join('/')}`);
  go(req, res, 'success', 'Freight rates were saved. Checkout and the freight estimator use them now.', '/settings');
}
