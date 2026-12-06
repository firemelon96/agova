import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_GENERIC_ERROR, apiError, apiErrorMessage, apiRequest } from '../src/lib/api-client';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('apiRequest', () => {
  it('sends JSON to the same origin', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal('fetch', fetchMock);
    await apiRequest('/api/v1/organizations/x/members', 'POST', { role: 'STAFF' });
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/organizations/x/members', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"role":"STAFF"}',
    });
  });

  it('sends no body or content type without a body', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal('fetch', fetchMock);
    await apiRequest('/api/v1/organizations/x/members/y', 'DELETE');
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/organizations/x/members/y', {
      method: 'DELETE',
      headers: undefined,
      body: undefined,
    });
  });
});

describe('apiErrorMessage', () => {
  const error = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('shows the API message for refusals and conflicts', async () => {
    const res = error(409, {
      error: { code: 'CONFLICT', message: 'This person is already a member' },
    });
    expect(await apiErrorMessage(res)).toBe('This person is already a member');
  });

  it('hides server errors and unexpected bodies', async () => {
    expect(
      await apiErrorMessage(error(500, { error: { code: 'INTERNAL_ERROR', message: 'x' } })),
    ).toBe(API_GENERIC_ERROR);
    expect(await apiErrorMessage(error(400, { nope: true }))).toBe(API_GENERIC_ERROR);
    expect(await apiErrorMessage(new Response('not json', { status: 400 }))).toBe(
      API_GENERIC_ERROR,
    );
  });
});

describe('apiError', () => {
  const error = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('returns the code, so callers can react to REAUTH_REQUIRED', async () => {
    const res = error(403, { error: { code: 'REAUTH_REQUIRED', message: 'Sign in again.' } });
    expect(await apiError(res)).toEqual({ code: 'REAUTH_REQUIRED', message: 'Sign in again.' });
  });

  it('returns no code for server errors and unexpected bodies', async () => {
    expect(await apiError(error(503, { error: { code: 'INTERNAL_ERROR', message: 'x' } }))).toEqual(
      { code: null, message: API_GENERIC_ERROR },
    );
    expect(await apiError(error(403, { error: { code: 'NOT_A_CODE', message: 'x' } }))).toEqual({
      code: null,
      message: API_GENERIC_ERROR,
    });
  });
});
