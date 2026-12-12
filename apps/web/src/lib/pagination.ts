/** How many pages `total` items fill at `size` a page; at least one. */
export function pageCount(total: number, size: number): number {
  return Math.max(1, Math.ceil(total / size));
}

/**
 * The page numbers a pager shows: the first and last, the current one and its neighbours, and a
 * gap where pages are left out. A gap of one page shows that page instead.
 */
export function pageItems(current: number, count: number): (number | 'gap')[] {
  const shown = new Set(
    [1, count, current - 1, current, current + 1].filter((p) => p >= 1 && p <= count),
  );
  const sorted = [...shown].sort((a, b) => a - b);
  const items: (number | 'gap')[] = [];
  for (const p of sorted) {
    const last = items.at(-1);
    if (typeof last === 'number' && p - last === 2) items.push(last + 1);
    else if (typeof last === 'number' && p - last > 2) items.push('gap');
    items.push(p);
  }
  return items;
}

/** "1–25 of 73": the items on page `page`. */
export function pageRange(page: number, size: number, total: number): string {
  if (total === 0) return '0 of 0';
  const first = (page - 1) * size + 1;
  const last = Math.min(total, page * size);
  return `${first}–${last} of ${total}`;
}
