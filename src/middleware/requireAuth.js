export function requireAuth(req, res, next) {
  if (res.locals.user) {
    return next();
  }

  req.session.flash = { tone: 'info', message: 'Sign in to your B2B account to continue.' };
  res.redirect(`/reseller-account?returnTo=${encodeURIComponent(req.originalUrl)}`);
}
