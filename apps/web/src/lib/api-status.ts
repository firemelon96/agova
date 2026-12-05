import { readinessResponseSchema, type ReadinessResponse } from '@agova/validation';

export type ApiStatus =
  | { state: 'ready'; readiness: ReadinessResponse }
  | { state: 'not-ready'; readiness: ReadinessResponse }
  | { state: 'unreachable' }
  | { state: 'invalid-response' };

const TIMEOUT_MS = 3000;

/**
 * Calls the API readiness endpoint and validates the response against the shared contract
 * (ADR-0003). Never throws: network failures and contract mismatches become explicit states.
 */
export async function getApiStatus(
  apiBaseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiStatus> {
  let response: Response;
  try {
    response = await fetchImpl(`${apiBaseUrl}/api/v1/health/ready`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { state: 'unreachable' };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { state: 'invalid-response' };
  }

  const parsed = readinessResponseSchema.safeParse(body);
  if (!parsed.success) {
    return { state: 'invalid-response' };
  }
  return parsed.data.status === 'ok'
    ? { state: 'ready', readiness: parsed.data }
    : { state: 'not-ready', readiness: parsed.data };
}
