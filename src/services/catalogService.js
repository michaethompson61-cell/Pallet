import * as lotRepository from '../repositories/lotRepository.js';
import * as divisionRepository from '../repositories/divisionRepository.js';
import { catalogQuerySchema } from '../validators/schemas.js';
import { paginate } from '../utils/pagination.js';
import { presentLot } from './lotPresenter.js';

const PER_PAGE = 12;
const FEATURED_LIMIT = 4;

export function getDivisionsWithCounts() {
  const counts = new Map(lotRepository.countByDivision().map((row) => [row.division_slug, row.total]));
  return divisionRepository
    .findAll()
    .filter((division) => division.visible === 1 && division.slug !== 'unsorted')
    .map((division) => ({ ...division, lotCount: counts.get(division.slug) ?? 0 }));
}

export function listFeatured({ condition } = {}) {
  return lotRepository.search({ featured: true, condition }, { limit: FEATURED_LIMIT }).map(presentLot);
}

export function getHomeData() {
  return {
    divisions: getDivisionsWithCounts(),
    featuredLots: listFeatured(),
    totalLots: lotRepository.count({}),
  };
}

export function getLot(lotNumber) {
  const row = lotRepository.findByLotNumber(lotNumber);
  return row ? presentLot(row) : null;
}

// Department pages are the same catalog with a preset filter (see src/data/departments.json).
export function listLots(rawQuery, department = { filter: {} }) {
  const parsed = catalogQuerySchema.safeParse(rawQuery);
  const query = parsed.success ? parsed.data : catalogQuerySchema.parse({});
  const preset = department.filter ?? {};

  const allowed = preset.divisions;
  const chosen = query.division;
  const divisions = chosen && (!allowed || allowed.includes(chosen)) ? [chosen] : allowed;

  const filters = {
    divisions,
    flash: preset.flash,
    condition: query.condition,
    query: query.q,
    minPriceCents: query.minPrice != null ? Math.round(query.minPrice * 100) : undefined,
    maxPriceCents: query.maxPrice != null ? Math.round(query.maxPrice * 100) : undefined,
  };

  const pagination = paginate({ total: lotRepository.count(filters), page: query.page, perPage: PER_PAGE });
  const rows = lotRepository.search(filters, { sort: query.sort, limit: PER_PAGE, offset: pagination.offset });
  const facets = getDivisionsWithCounts().filter((division) => !allowed || allowed.includes(division.slug));

  return { lots: rows.map(presentLot), pagination, query, facets };
}
