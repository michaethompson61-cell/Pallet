# Deployment

## Published catalog

On a fresh production database, the app loads the published pallet catalog from `src/data/publishedLots.json`. Its optimized product photos are stored in `public/images/published-lots/`. The snapshot contains public listing information only, not accounts, orders, or settings.

## Hosting requirements

- Use Node.js 22 or newer.
- Set `NODE_ENV=production` and provide a private `SESSION_SECRET` of at least 32 characters through the host's environment settings.
- Keep `DATABASE_PATH` and `UPLOAD_DIR` on persistent storage so orders, catalog edits, and uploaded photos survive restarts.
- Do not enable `SEED_MOCK_DATA` in production.
- Do not commit `.env` or `storage/`.
