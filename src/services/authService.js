import crypto from 'node:crypto';
import { db } from '../database/index.js';
import * as orderRepository from '../repositories/orderRepository.js';
import * as subscriberRepository from '../repositories/subscriberRepository.js';
import * as userRepository from '../repositories/userRepository.js';
import { HttpError } from '../utils/httpError.js';
import { hashPassword, verifyPassword } from '../utils/password.js';

let dummyHash;

export async function register({ email, password, fullName, businessName, phone }) {
  if (userRepository.findByEmail(email)) {
    throw new HttpError(409, 'An account with this email already exists.', { email: 'An account with this email already exists. Sign in instead.' });
  }

  const passwordHash = await hashPassword(password);

  try {
    const id = userRepository.create({ email, passwordHash, fullName, businessName, phone });
    return userRepository.findById(id);
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      throw new HttpError(409, 'An account with this email already exists.', { email: 'An account with this email already exists. Sign in instead.' });
    }
    throw error;
  }
}

// Always does one password hash, even for unknown emails, so response time does not reveal which emails exist.
export async function authenticate(email, password) {
  const user = userRepository.findByEmail(email);
  dummyHash ??= await hashPassword('not-a-real-password');
  const matches = await verifyPassword(password, user?.password_hash ?? dummyHash);

  return user && matches ? userRepository.findById(user.id) : null;
}

const wrongPassword = (field) => new HttpError(403, 'Incorrect password.', { [field]: 'Incorrect password.' });

// Edits name, business, phone and email. Changing the email (the sign-in name) needs the current password.
export async function updateProfile(userId, { fullName, businessName, email, phone, currentPassword }) {
  const current = userRepository.findAuthById(userId);

  if (email !== current.email.toLowerCase()) {
    if (!currentPassword) {
      throw new HttpError(403, 'Enter your current password to change your email.', { currentPassword: 'Enter your current password to change your email.' });
    }

    if (!(await verifyPassword(currentPassword, current.password_hash))) {
      throw wrongPassword('currentPassword');
    }

    const taken = userRepository.findByEmail(email);

    if (taken && taken.id !== userId) {
      throw new HttpError(409, 'An account with this email already exists.', { email: 'Another account already uses this email.' });
    }
  }

  try {
    userRepository.updateProfile(userId, { email, fullName, businessName, phone });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      throw new HttpError(409, 'An account with this email already exists.', { email: 'Another account already uses this email.' });
    }
    throw error;
  }

  return userRepository.findById(userId);
}

export async function changePassword(userId, { currentPassword, password }) {
  const current = userRepository.findAuthById(userId);

  if (!(await verifyPassword(currentPassword, current.password_hash))) {
    throw wrongPassword('currentPassword');
  }

  userRepository.updatePasswordHash(userId, await hashPassword(password));
}

// Removes an account. Returns 'deleted' (row removed) or 'anonymized' (the buyer has past orders, so those stay on file
// with every personal detail wiped). Used both by the buyer's own "Delete account" and by the Controller's Room.
export async function removeAccount(userId) {
  const current = userRepository.findAuthById(userId);
  const unusableHash = await hashPassword(crypto.randomUUID());

  return db.transaction(() => {
    subscriberRepository.removeByEmail(current.email);

    if (orderRepository.countForUser(userId) > 0) {
      userRepository.anonymize(userId, { email: `deleted-${userId}@deleted.invalid`, passwordHash: unusableHash });
      return 'anonymized';
    }

    userRepository.remove(userId);
    return 'deleted';
  })();
}

// Deletes the buyer's own account after re-checking their password.
export async function deleteAccount(userId, password) {
  const current = userRepository.findAuthById(userId);

  if (!(await verifyPassword(password, current.password_hash))) {
    throw wrongPassword('password');
  }

  return removeAccount(userId);
}

// Controller's Room: edits any buyer's details, and optionally sets a new password (which signs them out everywhere).
export async function updateUserAsOwner(userId, { fullName, businessName, email, phone, newPassword }) {
  const taken = userRepository.findByEmail(email);

  if (taken && taken.id !== userId) {
    throw new HttpError(409, 'Another account already uses this email.', { email: 'Another account already uses this email.' });
  }

  userRepository.updateProfile(userId, { email, fullName, businessName, phone });

  if (newPassword) {
    userRepository.updatePasswordHash(userId, await hashPassword(newPassword));
    return true;
  }

  return false;
}
