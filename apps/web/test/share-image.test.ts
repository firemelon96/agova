import { beforeEach, describe, expect, it, vi } from 'vitest';

let requestHeaders = new Headers();
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(requestHeaders) }));

const { requestOrigin, shareImageMetadata, shareImagePath } =
  await import('../src/lib/share-image');

beforeEach(() => {
  requestHeaders = new Headers();
});

describe('shareImagePath', () => {
  it("names the business's picture, or a trip's", () => {
    const image = '019a0000-0000-7000-8000-0000000000aa';
    const trip = '019a0000-0000-7000-8000-000000000001';
    expect(shareImagePath('island-tours', image)).toBe(
      `/api/v1/public/organizations/island-tours/share-image?v=${image}`,
    );
    expect(shareImagePath('island-tours', image, trip)).toBe(
      `/api/v1/public/organizations/island-tours/share-image?trip=${trip}&v=${image}`,
    );
  });
});

describe('requestOrigin', () => {
  it("takes the reverse proxy's host and scheme, or the Host header", async () => {
    requestHeaders = new Headers({ host: 'localhost:3000' });
    expect(await requestOrigin()).toBe('http://localhost:3000');
    requestHeaders = new Headers({
      host: 'internal:3000',
      'x-forwarded-host': 'kumpas.example',
      'x-forwarded-proto': 'https',
    });
    expect(await requestOrigin()).toBe('https://kumpas.example');
  });

  it('gives none for values that are not an origin', async () => {
    requestHeaders = new Headers({ host: 'evil.example/path' });
    expect(await requestOrigin()).toBeNull();
    requestHeaders = new Headers({ host: 'kumpas.example', 'x-forwarded-proto': 'javascript' });
    expect(await requestOrigin()).toBeNull();
    requestHeaders = new Headers();
    expect(await requestOrigin()).toBeNull();
  });
});

describe('shareImageMetadata', () => {
  it('describes a 1200 × 630 JPEG at a full address', async () => {
    requestHeaders = new Headers({ host: 'kumpas.example', 'x-forwarded-proto': 'https' });
    const path = shareImagePath('island-tours', '019a0000-0000-7000-8000-0000000000aa');
    expect(await shareImageMetadata(path, 'Island Tours')).toEqual({
      openGraph: {
        images: [
          {
            url: `https://kumpas.example${path}`,
            width: 1200,
            height: 630,
            type: 'image/jpeg',
            alt: 'Island Tours',
          },
        ],
      },
      twitter: { card: 'summary_large_image', images: [`https://kumpas.example${path}`] },
    });
  });

  it('says when the picture is the PNG card', async () => {
    requestHeaders = new Headers({ host: 'kumpas.example' });
    const share = await shareImageMetadata('/b/island-tours/share-card', 'x', 'image/png');
    expect(share.openGraph?.images[0]?.type).toBe('image/png');
  });

  it('adds nothing without a picture or an origin', async () => {
    expect(await shareImageMetadata(null, 'x')).toEqual({});
    expect(await shareImageMetadata('/p', 'x')).toEqual({});
  });
});
