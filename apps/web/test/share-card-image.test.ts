import { afterEach, expect, it, vi } from 'vitest';
import { shareCardPng } from '../src/lib/share-card-image';

afterEach(() => vi.unstubAllGlobals());

it('draws a 1200 × 630 PNG without the network, once for the same words', async () => {
  // Nothing may be fetched for a missing font or emoji: names would leave the server.
  const network = vi.fn(() => Promise.reject(new Error('No network')));
  vi.stubGlobal('fetch', network);
  const card = {
    business: 'Señor’s Tours',
    title: 'Tour A – Łódź, ₱ & “more”…',
    detail: 'Day · 8 h',
  };
  const [first, second] = await Promise.all([shareCardPng(card), shareCardPng({ ...card })]);
  expect(second).toBe(first);
  const png = Buffer.from(first);
  expect(png.toString('latin1', 1, 4)).toBe('PNG');
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  const fetched = network.mock.calls.map((call: unknown[]) => String(call[0]));
  expect(fetched.filter((url) => /^https?:/.test(url))).toEqual([]);
});
