import { describe, expect, it } from 'vitest';
import { fitHolds, heldSpans, type UnitHold } from '../../src/bookings/rental-units';

// Fitting holds onto units (ADR-0021): items go out of use whenever enough are free at every
// moment, even if no one unit is free the whole time.

const hold = (id: string, unitId: string, from: number, to: number): UnitHold => ({
  id,
  unitId,
  from,
  to,
});

describe('heldSpans', () => {
  it('cuts a period where the number held changes, half-open', () => {
    const holds = [hold('a', 'u1', 0, 10), hold('b', 'u2', 10, 20), hold('c', 'u1', 15, Infinity)];
    expect(heldSpans(holds, 5, 30)).toEqual([
      { from: 5, to: 10, held: 1 },
      { from: 10, to: 15, held: 1 },
      { from: 15, to: 20, held: 2 },
      { from: 20, to: 30, held: 1 },
    ]);
  });

  it('is one span when nothing is held, with no end if there is none', () => {
    expect(heldSpans([], 5, Infinity)).toEqual([{ from: 5, to: Infinity, held: 0 }]);
  });
});

describe('fitHolds', () => {
  const added = (from: number, to: number, count = 1) => ({ from, to, count });

  it('moves a later hold when no unit is free the whole time', () => {
    // One free at every moment, but u1 is held first and u2 after.
    const holds = [hold('a', 'u1', 10, 20), hold('b', 'u2', 20, 30)];
    const fit = fitHolds(['u1', 'u2'], holds, added(5, Infinity), 0);
    expect(fit?.units).toEqual(['u1']);
    expect([...(fit?.moves ?? [])]).toEqual([['a', 'u2']]);
  });

  it('never moves a hold in progress', () => {
    const holds = [hold('a', 'u1', -5, 20), hold('b', 'u2', 20, 30)];
    const fit = fitHolds(['u1', 'u2'], holds, added(5, Infinity), 0);
    expect(fit?.units).toEqual(['u2']);
    expect([...(fit?.moves ?? [])]).toEqual([['b', 'u1']]);
  });

  it('is null when too few are free at some moment', () => {
    const holds = [hold('a', 'u1', 10, 20), hold('b', 'u2', 15, 30)];
    expect(fitHolds(['u1', 'u2'], holds, added(0, 16), 0)).toBeNull();
  });

  it('fits exactly when no moment needs more units than there are, for random holds', () => {
    // A small fixed-seed generator, so a failure repeats.
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const units = ['u1', 'u2', 'u3', 'u4'];
    let fitted = 0;
    let refused = 0;
    for (let round = 0; round < 2000; round++) {
      const holds: UnitHold[] = [];
      for (let i = 0; i < 12; i++) {
        const from = random(40) - 8;
        const h = hold(`h${i}`, units[random(4)]!, from, from + 1 + random(12));
        const clash = holds.some((o) => o.unitId === h.unitId && o.from < h.to && o.to > h.from);
        if (!clash && h.to > 0) holds.push(h);
      }
      const from = random(30);
      const wanted = added(from, random(3) === 0 ? Infinity : from + 1 + random(15), 1 + random(3));
      const enough = heldSpans(holds, wanted.from, wanted.to).every(
        (s) => s.held + wanted.count <= units.length,
      );
      const fit = fitHolds(units, holds, wanted, 0);
      expect(fit !== null).toBe(enough);
      if (!fit) {
        refused++;
        continue;
      }
      fitted++;
      expect(fit.units).toHaveLength(wanted.count);
      const after = [
        ...holds.map((h) => ({ ...h, unitId: fit.moves.get(h.id) ?? h.unitId })),
        ...fit.units.map((unitId, i) => ({ id: `new${i}`, unitId, ...wanted })),
      ];
      // One assertion a round: one per pair is slow enough to time out on a busy computer.
      const clashes = after.flatMap((a, i) =>
        after
          .slice(i + 1)
          .filter((b) => a.unitId === b.unitId && a.from < b.to && a.to > b.from)
          .map((b) => [a, b]),
      );
      expect(clashes).toEqual([]);
      for (const h of holds) if (h.from <= 0) expect(fit.moves.has(h.id)).toBe(false);
    }
    expect(fitted).toBeGreaterThan(200);
    expect(refused).toBeGreaterThan(200);
  });
});
