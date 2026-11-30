// Account, cart and invoice pages must never be kept in a shared or back-button cache.
export function noStore(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}
