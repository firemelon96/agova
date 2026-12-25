// Fitting a rental's holds onto its hidden numbered units (ADR-0021), without the database.
// Half-open periods in milliseconds; Infinity has no end.

export interface UnitHold {
  id: string;
  unitId: string;
  from: number;
  to: number;
}

/** A stretch of time, and how many units are held throughout it. */
export interface HeldSpan {
  from: number;
  to: number;
  held: number;
}

/** [from, to) cut at every change in how many units are held. */
export function heldSpans(
  holds: readonly { from: number; to: number }[],
  from: number,
  to: number,
): HeldSpan[] {
  const inside = holds.filter((h) => h.from < to && h.to > from);
  const cuts = new Set([from]);
  for (const h of inside) {
    if (h.from > from) cuts.add(h.from);
    if (h.to < to) cuts.add(h.to);
  }
  const starts = [...cuts].sort((a, b) => a - b);
  return starts.map((start, i) => ({
    from: start,
    to: starts[i + 1] ?? to,
    held: inside.filter((h) => h.from <= start && h.to > start).length,
  }));
}

/**
 * Units for `count` new holds of [from, to), moving holds that have not started by `now` to other
 * units where that is needed. Null when more units would be needed at some moment than there are.
 *
 * Holds in progress keep their units. They all include `now`, so they take different units, and
 * every other hold starts after them; placing those by start, each on any unit free by then,
 * succeeds whenever no moment needs more units than there are.
 */
export function fitHolds(
  units: readonly string[],
  holds: readonly UnitHold[],
  added: { count: number; from: number; to: number },
  now: number,
): { units: string[]; moves: Map<string, string> } | null {
  const freeFrom = new Map(units.map((id) => [id, -Infinity]));
  for (const h of holds) {
    if (h.from <= now && h.to > now) freeFrom.set(h.unitId, h.to);
  }
  const waiting: { hold: UnitHold | null; from: number; to: number }[] = [
    ...holds.filter((h) => h.from > now).map((hold) => ({ hold, from: hold.from, to: hold.to })),
    ...Array.from({ length: added.count }, () => ({ hold: null, from: added.from, to: added.to })),
  ].sort((a, b) => a.from - b.from);
  const taken: string[] = [];
  const moves = new Map<string, string>();
  for (const { hold, from, to } of waiting) {
    const isFree = (id: string) => (freeFrom.get(id) ?? Infinity) <= from;
    const unit = hold && isFree(hold.unitId) ? hold.unitId : units.find(isFree);
    if (unit === undefined) return null;
    freeFrom.set(unit, to);
    if (hold === null) taken.push(unit);
    else if (unit !== hold.unitId) moves.set(hold.id, unit);
  }
  return { units: taken, moves };
}
