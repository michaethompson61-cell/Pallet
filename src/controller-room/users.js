import { destroySessionsForUser } from '../repositories/sessionStore.js';
import * as authService from '../services/authService.js';
import { HttpError } from '../utils/httpError.js';
import * as data from './data.js';
import { cleanQuery, go, paging, renderPage } from './render.js';
import { audit } from './security.js';
import { parse, userSchema } from './validators.js';

export function list(req, res) {
  const filters = { q: cleanQuery(req.query.q) };
  const page = paging(req, data.listUsers(filters, { limit: 1, offset: 0 }).total);
  const { rows } = data.listUsers(filters, { limit: page.limit, offset: page.offset });

  renderPage(res, 'users/list', { section: 'users', title: "Users | Controller's Room", rows, filters, isDeleted: data.isDeletedUser, ...page });
}

function loadUser(req, res) {
  const user = /^\d{1,9}$/.test(req.params.id) ? data.getUser(Number(req.params.id)) : null;

  if (!user) {
    go(req, res, 'error', 'That user no longer exists.', '/users');
    return null;
  }

  return user;
}

function renderEdit(res, user, { values, errors = {} }, status = 200) {
  renderPage(res, 'users/edit', {
    section: 'users', title: "User | Controller's Room", user, errors, deleted: data.isDeletedUser(user), orders: data.ordersOfUser(user.id),
    values: values ?? { fullName: user.full_name, businessName: user.business_name, email: user.email, phone: user.phone, newPassword: '' },
  }, status);
}

export function showEdit(req, res) {
  const user = loadUser(req, res);
  if (user) renderEdit(res, user, {});
}

export async function update(req, res) {
  const user = loadUser(req, res);
  if (!user) return;

  if (data.isDeletedUser(user)) return go(req, res, 'error', 'This account was deleted. Its details cannot be edited.', `/users/${user.id}`);

  const { data: parsed, errors } = parse(userSchema, req.body);

  if (errors) return renderEdit(res, user, { values: { ...req.body, newPassword: '' }, errors }, 422);

  try {
    const passwordChanged = await authService.updateUserAsOwner(user.id, parsed);
    if (passwordChanged) destroySessionsForUser(user.id);
    audit(req, 'user-updated', `User #${user.id} (${parsed.email})${passwordChanged ? ', password reset' : ''}`);
    go(req, res, 'success', `Saved the details of ${parsed.fullName}.${passwordChanged ? ' Their password was changed and they were signed out everywhere.' : ''}`, `/users/${user.id}`);
  } catch (error) {
    if (error instanceof HttpError && error.fields) return renderEdit(res, user, { values: { ...req.body, newPassword: '' }, errors: error.fields }, 409);
    throw error;
  }
}

export async function remove(req, res) {
  const user = loadUser(req, res);
  if (!user) return;

  if (data.isDeletedUser(user)) return go(req, res, 'info', 'This account is already deleted.', '/users');

  const outcome = await authService.removeAccount(user.id);
  destroySessionsForUser(user.id);
  audit(req, 'user-deleted', `User #${user.id} (${outcome === 'anonymized' ? 'orders kept, personal details wiped' : 'removed'})`);
  go(req, res, 'success', outcome === 'anonymized' ? `${user.full_name}'s account was deleted. Their past orders stay on file without personal details.` : `${user.full_name}'s account was deleted.`, '/users');
}
