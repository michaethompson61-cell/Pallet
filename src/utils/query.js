// Builds "?q=...&page=2" style strings from the parsed catalog query, skipping empty values.
export function buildQuery(query, overrides = {}) {
  const merged = { ...query, ...overrides };
  const params = new URLSearchParams();

  for (const key of ['q', 'division', 'condition', 'minPrice', 'maxPrice']) {
    if (merged[key] !== undefined && merged[key] !== '') params.set(key, merged[key]);
  }

  if (merged.sort && merged.sort !== 'featured') params.set('sort', merged.sort);
  if (merged.page && merged.page > 1) params.set('page', merged.page);

  const text = params.toString();
  return text ? `?${text}` : '';
}
