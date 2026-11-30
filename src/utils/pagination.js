export function paginate({ total, page, perPage }) {
  const pages = Math.max(1, Math.ceil(total / perPage));
  const current = Math.min(Math.max(1, page), pages);

  return {
    page: current,
    pages,
    perPage,
    total,
    offset: (current - 1) * perPage,
    hasPrevious: current > 1,
    hasNext: current < pages,
  };
}
