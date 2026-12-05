import { describe, expect, it } from 'vitest';
import { getApiStatus } from '../src/lib/api-status';

const BASE = 'http://api.test';

function respondWith(status: number, body: unknown): typeof fetch {
  return (input) => {
    expect(String(input as string)).toBe(`${BASE}/api/v1/health/ready`);
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

describe('getApiStatus', () => {
  it('reports ready when the API and database are ok', async () => {
    const status = await getApiStatus(
      BASE,
      respondWith(200, { status: 'ok', checks: { database: 'ok' } }),
    );
    expect(status).toEqual({
      state: 'ready',
      readiness: { status: 'ok', checks: { database: 'ok' } },
    });
  });

  it('reports not-ready on a 503 readiness response', async () => {
    const status = await getApiStatus(
      BASE,
      respondWith(503, { status: 'unavailable', checks: { database: 'unavailable' } }),
    );
    expect(status.state).toBe('not-ready');
  });

  it('reports invalid-response when the body does not match the contract', async () => {
    const status = await getApiStatus(BASE, respondWith(200, { status: 'great' }));
    expect(status).toEqual({ state: 'invalid-response' });
  });

  it('reports invalid-response when the body is not JSON', async () => {
    const status = await getApiStatus(BASE, () =>
      Promise.resolve(new Response('<html>', { status: 502 })),
    );
    expect(status).toEqual({ state: 'invalid-response' });
  });

  it('reports unreachable when the request fails', async () => {
    const status = await getApiStatus(BASE, () => Promise.reject(new TypeError('fetch failed')));
    expect(status).toEqual({ state: 'unreachable' });
  });
});
