import { describe, expect, it } from 'vitest';
import { ConnectionHolds, UNPAID_HOLDS_PER_CONNECTION } from '../../src/public/connection-holds';

// At most 5 unpaid rental bookings per connection and business (owner decision, 2026-12-24).
describe('ConnectionHolds', () => {
  function setup(maxKeys?: number) {
    const state = { now: 0, paid: new Set<string>() };
    const holds = new ConnectionHolds(
      (ids) => Promise.resolve(ids.filter((id) => !state.paid.has(id)).length),
      () => state.now,
      maxKeys,
    );
    const fill = async (key: string) => {
      for (let i = 0; i < UNPAID_HOLDS_PER_CONNECTION; i++)
        (await holds.reserve(key)).keep(`${key}${i}`);
    };
    return { state, holds, fill };
  }

  it('refuses one more than the limit, per key', async () => {
    const { holds, fill } = setup();
    await fill('a');
    await expect(holds.reserve('a')).rejects.toThrow('Too many unpaid bookings');
    await expect(holds.reserve('b')).resolves.toBeDefined();
  });

  it('counts bookings still being made, and gives a released place back', async () => {
    const { holds } = setup();
    const tries = await Promise.allSettled(
      Array.from({ length: UNPAID_HOLDS_PER_CONNECTION + 1 }, () => holds.reserve('a')),
    );
    expect(tries.filter((t) => t.status === 'rejected')).toHaveLength(1);
    const first = tries.find((t) => t.status === 'fulfilled');
    first?.value.release();
    await expect(holds.reserve('a')).resolves.toBeDefined();
  });

  it('frees a place once a booking is paid, or its hold has ended', async () => {
    const { state, holds, fill } = setup();
    await fill('a');
    state.paid.add('a0');
    (await holds.reserve('a')).keep('a5');
    await expect(holds.reserve('a')).rejects.toThrow();
    state.now += 21 * 60_000;
    await expect(holds.reserve('a')).resolves.toBeDefined();
  });

  it('keeps a bounded number of connections', async () => {
    const { holds, fill } = setup(1);
    await fill('a');
    await holds.reserve('b');
    await expect(holds.reserve('a')).resolves.toBeDefined();
  });
});
