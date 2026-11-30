import { pageTitle, site } from '../config/site.js';
import * as catalogService from '../services/catalogService.js';
import * as manifestService from '../services/manifestService.js';
import { accessOptions, palletOptions } from '../services/freightService.js';
import { buildQuery } from '../utils/query.js';
import { formatMoney } from '../utils/money.js';
import { catalogQuerySchema } from '../validators/schemas.js';

export function home(req, res) {
  res.render('pages/home', {
    title: `${site.name} | Wholesale Pallet & Truckload Liquidation`,
    pageScript: 'home',
    palletOptions,
    accessOptions,
    ...catalogService.getHomeData(),
  });
}

// HTML fragment used by the home page filter chips (swapped in without a reload).
export function featuredFragment(req, res) {
  const parsed = catalogQuerySchema.safeParse(req.query);
  const condition = parsed.success ? parsed.data.condition : undefined;
  res.render('partials/featuredGrid', { layout: false, lots: catalogService.listFeatured({ condition }) });
}

export const catalog = (department) => (req, res) => {
  const result = catalogService.listLots(req.query, department);

  res.render('pages/catalog', {
    title: pageTitle(`${department.label}`),
    pageScript: 'catalog',
    department,
    pageUrl: (page) => `${req.path}${buildQuery(result.query, { page })}`,
    ...result,
  });
};

export function lotDetail(req, res, next) {
  const preview = manifestService.getPreview(req.params.lotNumber);

  if (!preview) {
    return next();
  }

  res.render('pages/lot', {
    title: pageTitle(`${preview.lot.badgeLabel} | ${preview.lot.shortTitle}`),
    pageScript: 'lot',
    ...preview,
  });
}

export function lotBreakdown(req, res, next) {
  const data = manifestService.getBreakdown(req.params.lotNumber);

  if (!data) {
    return next();
  }

  const hasRetail = data.totalRetailCents > 0;

  res.render('pages/breakdown', {
    title: pageTitle(`Items & prices | ${data.lot.badgeLabel}`),
    pageScript: 'lot',
    ...data,
    retail: formatMoney(data.totalRetailCents),
    discountPercent: hasRetail && data.priceCents > 0 && data.priceCents <= data.totalRetailCents ? Math.round((1 - data.priceCents / data.totalRetailCents) * 100) : null,
    priceAboveRetail: hasRetail && data.priceCents > 0 && data.priceCents > data.totalRetailCents,
  });
}

export function freightQuotes(req, res) {
  res.render('pages/freightQuotes', { title: pageTitle(`Freight Quotes`), pageScript: 'freightQuotes', palletOptions, accessOptions });
}

export function freightPolicies(req, res) {
  res.render('pages/policies', { title: pageTitle(`Freight Policies`), palletOptions, accessOptions });
}
