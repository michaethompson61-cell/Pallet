import { pageTitle } from '../config/site.js';
import * as authService from '../services/authService.js';
import * as orderService from '../services/orderService.js';
import { SESSION_COOKIE } from '../middleware/session.js';
import { destroySessionsForUser } from '../repositories/sessionStore.js';
import { HttpError } from '../utils/httpError.js';
import { safeReturnTo } from '../utils/url.js';
import { changePasswordSchema, deleteAccountSchema, loginSchema, parseForm, registerSchema, updateProfileSchema } from '../validators/schemas.js';

const promisifySession = (req, method) => new Promise((resolve, reject) => req.session[method]((error) => (error ? reject(error) : resolve())));

// A fresh session id on every sign-in blocks session-fixation attacks. The guest cart is carried over.
async function signIn(req, user) {
  const guestCart = req.session.cart;
  await promisifySession(req, 'regenerate');
  req.session.userId = user.id;
  if (guestCart) req.session.cart = guestCart;
  await promisifySession(req, 'save');
}

function renderAccount(res, status, extra = {}) {
  res.status(status).render('pages/account', { title: pageTitle(`B2B Portal`), activeForm: 'login', returnTo: '', ...extra });
}

export function show(req, res) {
  const { user } = res.locals;

  if (!user) {
    return renderAccount(res, 200, { returnTo: safeReturnTo(req.query.returnTo, ''), activeForm: req.query.form === 'register' ? 'register' : 'login' });
  }

  res.render('pages/dashboard', {
    title: pageTitle(`My Account`),
    orders: orderService.listOrdersForUser(user.id),
  });
}

export async function login(req, res) {
  const { data, errors } = parseForm(loginSchema, req.body);

  if (errors) {
    return renderAccount(res, 422, { errors, values: { email: req.body?.email ?? '' }, returnTo: safeReturnTo(req.body?.returnTo, '') });
  }

  const user = await authService.authenticate(data.email, data.password);

  if (!user) {
    return renderAccount(res, 401, {
      errors: { _form: 'Invalid email or password.' },
      values: { email: data.email },
      returnTo: safeReturnTo(data.returnTo, ''),
    });
  }

  await signIn(req, user);
  res.redirect(safeReturnTo(data.returnTo, '/reseller-account'));
}

export async function register(req, res) {
  const { data, errors } = parseForm(registerSchema, req.body);
  const values = { ...req.body, password: '', confirmPassword: '' };

  if (errors) {
    return renderAccount(res, 422, { errors, values, activeForm: 'register' });
  }

  try {
    const user = await authService.register(data);
    await signIn(req, user);
    req.session.flash = { tone: 'success', message: 'Your B2B account is ready.' };
    res.redirect('/reseller-account');
  } catch (error) {
    if (error instanceof HttpError && error.status === 409) {
      return renderAccount(res, 409, { errors: error.fields, values, activeForm: 'register' });
    }
    throw error;
  }
}

export async function logout(req, res) {
  await promisifySession(req, 'destroy');
  res.clearCookie(SESSION_COOKIE);
  res.redirect('/');
}

// ---------- Edit and delete the signed-in buyer's own account ----------

function renderEdit(res, status, extra = {}) {
  res.status(status).render('pages/accountEdit', {
    title: pageTitle(`Edit Account`),
    activeForm: 'profile',
    orderCount: orderService.countOrdersForUser(res.locals.user.id),
    ...extra,
  });
}

export function showEdit(req, res) {
  renderEdit(res, 200);
}

export async function updateProfile(req, res) {
  const { data, errors } = parseForm(updateProfileSchema, req.body);
  const values = { ...req.body, currentPassword: '' };

  if (errors) {
    return renderEdit(res, 422, { errors, values });
  }

  try {
    await authService.updateProfile(res.locals.user.id, data);
    req.session.flash = { tone: 'success', message: 'Your account details were updated.' };
    res.redirect('/reseller-account');
  } catch (error) {
    if (error instanceof HttpError && error.fields) {
      return renderEdit(res, error.status, { errors: error.fields, values });
    }
    throw error;
  }
}

export async function changePassword(req, res) {
  const { data, errors } = parseForm(changePasswordSchema, req.body);

  if (errors) {
    return renderEdit(res, 422, { errors, activeForm: 'password' });
  }

  try {
    await authService.changePassword(res.locals.user.id, data);
  } catch (error) {
    if (error instanceof HttpError && error.fields) {
      return renderEdit(res, error.status, { errors: error.fields, activeForm: 'password' });
    }
    throw error;
  }

  // Sign out every device (including this one), then sign this browser straight back in with a fresh session.
  destroySessionsForUser(res.locals.user.id);
  await signIn(req, res.locals.user);
  req.session.flash = { tone: 'success', message: 'Your password was changed. Any other devices were signed out.' };
  await promisifySession(req, 'save');
  res.redirect('/reseller-account');
}

export async function deleteAccount(req, res) {
  const { data, errors } = parseForm(deleteAccountSchema, req.body);

  if (errors) {
    return renderEdit(res, 422, { errors, activeForm: 'delete' });
  }

  try {
    await authService.deleteAccount(res.locals.user.id, data.password);
  } catch (error) {
    if (error instanceof HttpError && error.fields) {
      return renderEdit(res, error.status, { errors: error.fields, activeForm: 'delete' });
    }
    throw error;
  }

  // Remove every session of this account, then give the browser a clean guest session for the goodbye message.
  destroySessionsForUser(res.locals.user.id);
  await promisifySession(req, 'regenerate');
  req.session.flash = { tone: 'success', message: 'Your account has been deleted.' };
  await promisifySession(req, 'save');
  res.redirect('/');
}
