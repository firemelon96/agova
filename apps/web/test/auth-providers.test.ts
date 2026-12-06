import { describe, expect, it } from 'vitest';
import { getAuthProviders } from '../src/lib/auth-providers';

const API = 'http://api.internal:4000';

function fetchReturning(response: Response | Error): typeof fetch {
  return (input) => {
    expect(input instanceof Request ? input.url : input.toString()).toBe(
      `${API}/api/v1/auth/providers`,
    );
    return response instanceof Error ? Promise.reject(response) : Promise.resolve(response);
  };
}

describe('getAuthProviders', () => {
  it('returns the API answer', async () => {
    expect(await getAuthProviders(API, fetchReturning(Response.json({ google: true })))).toEqual({
      google: true,
    });
  });

  it('shows no providers when the API is unreachable', async () => {
    expect(await getAuthProviders(API, fetchReturning(new Error('ECONNREFUSED')))).toEqual({
      google: false,
    });
  });

  it('shows no providers on an error status or an unexpected body', async () => {
    expect(
      await getAuthProviders(API, fetchReturning(Response.json({ google: true }, { status: 500 }))),
    ).toEqual({ google: false });
    expect(await getAuthProviders(API, fetchReturning(Response.json({ google: 'yes' })))).toEqual({
      google: false,
    });
    expect(await getAuthProviders(API, fetchReturning(new Response('not json')))).toEqual({
      google: false,
    });
  });
});
