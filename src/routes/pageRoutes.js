import { Router } from 'express';
import { departments } from '../data/index.js';
import * as divisionRepository from '../repositories/divisionRepository.js';
import * as pageController from '../controllers/pageController.js';

const router = Router();

router.get('/', pageController.home);
router.get('/partials/featured-lots', pageController.featuredFragment);
router.get('/lots/:lotNumber', pageController.lotDetail);
router.get('/lots/:lotNumber/breakdown', pageController.lotBreakdown);
router.get('/freight-quotes', pageController.freightQuotes);
// Old address of the freight quotes page: keep existing links and bookmarks working.
router.get('/local-pickup-and-freight-quotes', (req, res) => res.redirect(301, '/freight-quotes'));
router.get('/freight-policies', pageController.freightPolicies);

// One catalog page, one route per department (the list lives in src/data/departments.json).
for (const department of departments.filter((entry) => entry.filter)) {
  router.get(department.path, pageController.catalog(department));
}

// A category page, by the category's address (/category/<slug>). Only visible categories have one.
router.get('/category/:slug', (req, res, next) => {
  const division = divisionRepository.findBySlug(req.params.slug);

  if (!division || division.visible !== 1 || division.slug === 'unsorted') {
    return next();
  }

  return pageController.catalog({ slug: `category-${division.slug}`, label: division.name, path: req.path, filter: { divisions: [division.slug] } })(req, res);
});

export default router;
