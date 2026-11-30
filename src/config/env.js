import path from 'node:path';
import { z } from 'zod';

export const rootDir = path.resolve(import.meta.dirname, '../..');

// .env is optional: real deployments usually inject variables directly.
try {
  process.loadEnvFile(path.join(rootDir, '.env'));
} catch {
  // no .env file, rely on process.env
}

const DEV_SECRET = 'development-only-secret-do-not-use-in-production';
const isProduction = process.env.NODE_ENV === 'production';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  SESSION_SECRET: z
    .string({ error: 'SESSION_SECRET is required in production' })
    .min(32, 'SESSION_SECRET must be at least 32 characters'),
  DATABASE_PATH: z.string().default('storage/database/store.sqlite'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  // Order notification email (sent to the wholesale desk whenever a buyer clicks "Reserve Pallets & Request Invoice").
  // Needs a real mailbox to send through. For Gmail: SMTP_USER = the Gmail address, SMTP_PASS = a Google "App Password".
  ORDER_NOTIFY_EMAIL: z.string().trim().email().default('palletliquidation252@gmail.com'),
  SMTP_HOST: z.string().trim().default('smtp.gmail.com'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(465),
  SMTP_SECURE: z.enum(['true', 'false']).optional(),
  SMTP_USER: z.string().trim().optional(),
  SMTP_PASS: z.string().optional(),
  // Address the email is sent FROM (must be allowed by the SMTP account). Defaults to SMTP_USER.
  ORDER_EMAIL_FROM: z.string().trim().email().optional(),
  // Controller's Room (the owner-only admin area). It is switched on only when BOTH values are set.
  // CONTROLLER_PATH is the secret part of its web address; nothing on the site links to it.
  CONTROLLER_PATH: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{20,80}$/, 'CONTROLLER_PATH must be 20-80 letters, digits, "-" or "_" (it becomes the secret web address)')
    .optional(),
  CONTROLLER_PASSWORD: z.string().min(12, 'CONTROLLER_PASSWORD must be at least 12 characters').max(200).optional(),
  // Number of worker processes (1 = a single process). Each worker serves requests; scheduled jobs run once in the primary.
  WEB_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(1),
  // Page requests one visitor (one address) may make per 15 minutes before they are asked to wait.
  // Raise it only for load testing, or behind a proxy that gives every visitor their real address (TRUST_PROXY).
  RATE_LIMIT_PER_15_MIN: z.coerce.number().int().min(10).max(100_000_000).default(600),
  // Where photos uploaded in the Controller's Room are stored. Keep it on persistent storage (it holds your pallet photos).
  UPLOAD_DIR: z.string().default('storage/uploads'),
  // Loads src/data/*.json when the catalog is empty. On by default except in production, so fake lots never go live by accident.
  SEED_MOCK_DATA: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? !isProduction : value === 'true')),
});

// Development and tests get a throwaway secret. Production never does: it must be supplied or the app refuses to start.
// A blank line such as "SMTP_USER=" in .env means "not set" (it must not count as an invalid value).
const input = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ''));
if (!isProduction && !input.SESSION_SECRET) {
  input.SESSION_SECRET = DEV_SECRET;
}

const parsed = schema.safeParse(input);

if (!parsed.success) {
  const details = parsed.error.issues.map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`);
  console.error(`Invalid environment configuration:\n${details.join('\n')}`);
  process.exit(1);
}

const resolveInRoot = (value) => (value === ':memory:' ? value : path.resolve(rootDir, value));

export const env = {
  ...parsed.data,
  isProduction: parsed.data.NODE_ENV === 'production',
  databasePath: resolveInRoot(parsed.data.DATABASE_PATH),
  uploadDir: resolveInRoot(parsed.data.UPLOAD_DIR),
  rateLimitPer15Min: parsed.data.RATE_LIMIT_PER_15_MIN,
  // Bulk-import folders waiting for review or being written (kept off the public web).
  stagingDir: resolveInRoot(path.join(path.dirname(parsed.data.UPLOAD_DIR), 'staging')),
  controller: {
    enabled: Boolean(parsed.data.CONTROLLER_PATH && parsed.data.CONTROLLER_PASSWORD),
    path: parsed.data.CONTROLLER_PATH ?? null,
    password: parsed.data.CONTROLLER_PASSWORD ?? null,
  },
  mail: {
    notifyTo: parsed.data.ORDER_NOTIFY_EMAIL,
    host: parsed.data.SMTP_HOST,
    port: parsed.data.SMTP_PORT,
    // Port 465 uses implicit TLS; other ports (587) upgrade with STARTTLS.
    secure: parsed.data.SMTP_SECURE === undefined ? parsed.data.SMTP_PORT === 465 : parsed.data.SMTP_SECURE === 'true',
    user: parsed.data.SMTP_USER || null,
    pass: parsed.data.SMTP_PASS || null,
    from: parsed.data.ORDER_EMAIL_FROM || parsed.data.SMTP_USER || null,
  },
};
