import { meResponseSchema, type MeResponse } from '@agova/validation';
import { cache } from 'react';

export type CurrentUser =
  | {
      state: 'signed-in';
      user: MeResponse['user'];
      signInMethods: MeResponse['signInMethods'];
      isOperator: boolean;
    }
  | { state: 'signed-out' }
  | { state: 'unavailable' };

const TIMEOUT_MS = 3000;

/**
 * Asks the API who the current user is by forwarding the browser's cookie header. The API
 * verifies the session against PostgreSQL (ADR-0009); the web app never inspects the token.
 */
// Cached per request: the signed-in app's layout and the page both use it.
export const getCurrentUser = cache(async function getCurrentUser(
  apiBaseUrl: string,
  cookieHeader: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<CurrentUser> {
  if (!cookieHeader) {
    return { state: 'signed-out' };
  }

  let response: Response;
  try {
    response = await fetchImpl(`${apiBaseUrl}/api/v1/me`, {
      headers: { cookie: cookieHeader },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { state: 'unavailable' };
  }

  if (response.status === 401) {
    return { state: 'signed-out' };
  }
  if (!response.ok) {
    return { state: 'unavailable' };
  }

  try {
    const parsed = meResponseSchema.safeParse(await response.json());
    return parsed.success
      ? {
          state: 'signed-in',
          user: parsed.data.user,
          signInMethods: parsed.data.signInMethods,
          isOperator: parsed.data.isOperator,
        }
      : { state: 'unavailable' };
  } catch {
    return { state: 'unavailable' };
  }
});
