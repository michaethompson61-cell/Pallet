import { z } from 'zod';
import { freightRates } from '../data/index.js';
import { LOT_NUMBER_PATTERN } from './patterns.js';

const emptyToUndefined = (value) => (value === '' ? undefined : value);
const optionalNumber = (max) => z.preprocess(emptyToUndefined, z.coerce.number().min(0).max(max).optional());

const lotNumber = z.string().trim().regex(LOT_NUMBER_PATTERN, 'Enter a valid lot number.');
const quantity = z.coerce.number().int().min(1, 'Quantity must be at least 1.').max(99, 'Quantity is too large.');
const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')).pipe(z.string().max(254));
const phone = z.string().trim().regex(/^[0-9+()\-.\s]{7,20}$/, 'Enter a valid phone number.');

export const catalogQuerySchema = z.object({
  q: z.preprocess(emptyToUndefined, z.string().trim().max(80).optional()),
  division: z.preprocess(emptyToUndefined, z.string().regex(/^[a-z0-9-]{1,40}$/).optional()),
  condition: z.preprocess(emptyToUndefined, z.enum(['overstock', 'returns', 'truckload']).optional()),
  sort: z.preprocess(emptyToUndefined, z.enum(['featured', 'price-asc', 'price-desc', 'savings', 'units']).default('featured')),
  minPrice: optionalNumber(1_000_000),
  maxPrice: optionalNumber(1_000_000),
  page: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(500).default(1)),
});

export const addToCartSchema = z.object({ lotNumber, quantity: quantity.default(1) }).strict();
export const setQuantitySchema = z.object({ quantity }).strict();

const palletValues = freightRates.palletOptions.map((option) => option.value);
const accessValues = freightRates.accessOptions.map((option) => option.value);

export const freightQuoteSchema = z
  .object({
    zip: z.string().trim().regex(/^\d{5}$/, 'Please enter a valid 5-digit destination Zip Code.'),
    pallets: z.coerce.number().refine((value) => palletValues.includes(value), 'Choose a pallet count from the list.'),
    access: z.enum(accessValues, 'Choose a delivery requirement from the list.'),
  })
  .strict();

export const subscribeSchema = z.object({ email }).strict();

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Enter your password.').max(128),
  returnTo: z.string().max(300).optional(),
});

export const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Enter your full name.').max(100),
    businessName: z.string().trim().min(2, 'Enter your business name.').max(120),
    email,
    phone,
    password: z.string().min(10, 'Use at least 10 characters.').max(128, 'Use 128 characters or fewer.'),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match.',
  });

export const checkoutSchema = z
  .object({
    deliveryMethod: z.enum(['freight'], 'Orders are delivered by freight.').default('freight'),
    zip: z.preprocess(emptyToUndefined, z.string().trim().regex(/^\d{5}$/, 'Enter a valid 5-digit Zip Code.').optional()),
    access: z.preprocess(emptyToUndefined, z.enum(accessValues).optional()),
    notes: z.string().trim().max(500, 'Keep notes under 500 characters.').default(''),
  })
  .superRefine((data, context) => {
    if (!data.zip) {
      context.addIssue({ code: 'custom', path: ['zip'], message: 'Enter the destination Zip Code for freight.' });
    }
    if (!data.access) {
      context.addIssue({ code: 'custom', path: ['access'], message: 'Choose a delivery requirement.' });
    }
  });

const newPassword = z.string().min(10, 'Use at least 10 characters.').max(128, 'Use 128 characters or fewer.');

export const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter your full name.').max(100),
  businessName: z.string().trim().min(2, 'Enter your business name.').max(120),
  email,
  phone,
  currentPassword: z.string().max(128).default(''),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password.').max(128),
    password: newPassword,
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, { path: ['confirmPassword'], message: 'Passwords do not match.' })
  .refine((data) => data.password !== data.currentPassword, { path: ['password'], message: 'Choose a password different from your current one.' });

export const deleteAccountSchema = z.object({
  password: z.string().min(1, 'Enter your password to confirm.').max(128),
  confirm: z.literal('yes', 'Tick the box to confirm you want to delete your account.'),
});

// Quick order pad: parallel arrays (lotNumber[], quantity[]) become a list of rows. Blank rows are skipped.
export const quickOrderSchema = z.object({
  lotNumber: z.union([z.string(), z.array(z.string())]).default([]),
  quantity: z.union([z.string(), z.array(z.string())]).default([]),
});

export function parseQuickOrderRows(body) {
  const parsed = quickOrderSchema.parse(body ?? {});
  const lotNumbers = [].concat(parsed.lotNumber).slice(0, 20);
  const quantities = [].concat(parsed.quantity);

  return lotNumbers
    .map((value, index) => ({ lotNumber: value.trim(), quantity: quantities[index]?.trim() || '1', row: index + 1 }))
    .filter((row) => row.lotNumber !== '');
}

export const quickOrderRowSchema = z.object({ lotNumber, quantity });

// Turns a zod error into { fieldName: "first message" } for forms.
export function fieldErrors(error) {
  const errors = {};

  for (const issue of error.issues) {
    const key = issue.path.join('.') || '_form';
    errors[key] ??= issue.message;
  }

  return errors;
}

export function parseForm(schema, input) {
  const result = schema.safeParse(input ?? {});
  return result.success ? { data: result.data, errors: null } : { data: null, errors: fieldErrors(result.error) };
}

export const manifestSearchSchema = z.object({
  q: z.string().trim().min(1, 'Please enter a search query or lot number.').max(80),
});
