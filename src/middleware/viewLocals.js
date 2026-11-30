import { site } from '../config/site.js';
import { paths } from '../config/paths.js';
import { departments } from '../data/index.js';
import * as divisionRepository from '../repositories/divisionRepository.js';

// Top navigation: All pallets, then the visible categories in the owner's order, then the fixed pages.
function navigationItems() {
  const categories = divisionRepository
    .findAll()
    .filter((division) => division.visible === 1 && division.slug !== 'unsorted')
    .map((division) => ({ slug: `category-${division.slug}`, label: division.name, path: `/category/${division.slug}` }));
  const fixed = departments.filter((entry) => ['all-pallet-lots', 'daily-flash-liquidation', 'freight-quotes'].includes(entry.slug));
  const all = fixed.find((entry) => entry.slug === 'all-pallet-lots');
  const rest = fixed.filter((entry) => entry.slug !== 'all-pallet-lots');
  return [all, ...categories, ...rest].filter(Boolean);
}
import * as userRepository from '../repositories/userRepository.js';
import * as cartService from '../services/cartService.js';
import { assetUrl } from '../utils/assets.js';
import { imageUrl } from '../utils/media.js';
import { formatMoney } from '../utils/money.js';
import { conditionToneClasses, ui } from '../utils/ui.js';

// Everything the templates can use without being passed in by a controller.
export function viewLocals(req, res, next) {
  const user = req.session.userId ? userRepository.findById(req.session.userId) : null;

  if (req.session.userId && !user) {
    delete req.session.userId;
  }

  Object.assign(res.locals, {
    site,
    departments,
    paths,
    navDivisions: divisionRepository.findAll().filter((division) => division.visible === 1 && division.slug !== 'unsorted'),
    navItems: navigationItems(),
    searchQuery: typeof req.query.q === 'string' ? req.query.q.slice(0, 80) : '',
    searchDivision: typeof req.query.division === 'string' ? req.query.division : '',
    user,
    currentPath: req.path,
    cartSummary: cartService.summarize(req.session),
    flash: req.session.flash ?? null,
    title: site.name,
    pageScript: null,
    errors: {},
    values: {},
    formatMoney,
    assetUrl,
    imageUrl,
    ui,
    conditionToneClasses,
  });

  delete req.session.flash;
  next();
}
