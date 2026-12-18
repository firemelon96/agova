import { describe, expect, it } from 'vitest';
import { displayAddress, publicPageLive } from '../src/lib/public-page-status';
import { qrCode } from '../src/lib/qr';

describe('publicPageLive', () => {
  it('is live with a published website or at least one published service', () => {
    expect(publicPageLive(true, [])).toBe(true);
    expect(publicPageLive(false, ['DRAFT', 'PUBLISHED'])).toBe(true);
    expect(publicPageLive(true, null)).toBe(true);
    expect(publicPageLive(null, ['PUBLISHED'])).toBe(true);
  });

  it('is not live with neither', () => {
    expect(publicPageLive(false, [])).toBe(false);
    expect(publicPageLive(false, ['DRAFT', 'ARCHIVED'])).toBe(false);
  });

  it('claims nothing when a read failed and nothing proves it live', () => {
    expect(publicPageLive(null, ['DRAFT'])).toBeNull();
    expect(publicPageLive(false, null)).toBeNull();
    expect(publicPageLive(null, null)).toBeNull();
  });
});

describe('displayAddress', () => {
  it('drops the scheme', () => {
    expect(displayAddress('https://getkumpas.com/b/el-nido-tours')).toBe(
      'getkumpas.com/b/el-nido-tours',
    );
    expect(displayAddress('/b/el-nido-tours')).toBe('/b/el-nido-tours');
  });
});

describe('qrCode', () => {
  it('draws a square code with its three finder patterns', () => {
    const { size, path } = qrCode('https://getkumpas.com/b/el-nido-tours');
    expect(size).toBeGreaterThanOrEqual(21);
    expect((size - 17) % 4).toBe(0);
    // The finder patterns' corners are dark: top left, top right, bottom left.
    for (const corner of ['M0 0h', `M${size - 1} 0h`, `M0 ${size - 1}h`]) {
      expect(path).toContain(corner);
    }
  });
});
