import { authProvidersResponseSchema, type AuthProvidersResponse } from '@agova/validation';

const TIMEOUT_MS = 3000;
const NONE: AuthProvidersResponse = { google: false };

/**
 * Asks the API which sign-in providers are configured (ADR-0011). Never throws: if the API is
 * unreachable or answers unexpectedly, no provider buttons are shown and password sign-in
 * still works.
 */
export async function getAuthProviders(
  apiBaseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AuthProvidersResponse> {
  try {
    const response = await fetchImpl(`${apiBaseUrl}/api/v1/auth/providers`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return NONE;
    const parsed = authProvidersResponseSchema.safeParse(await response.json());
    return parsed.success ? parsed.data : NONE;
  } catch {
    return NONE;
  }
}
