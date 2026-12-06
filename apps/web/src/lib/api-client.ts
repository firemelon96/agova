import { errorResponseSchema } from '@agova/validation';

export const API_GENERIC_ERROR = 'Something went wrong. Please try again.';
export const API_NETWORK_ERROR = 'Network error. Please try again.';

/**
 * Calls the API from the browser through the web app's own origin (ADR-0009). The browser adds
 * the session cookie and the Origin header, which the API checks on every write (review M4).
 */
export function apiRequest(
  path: `/api/v1/${string}`,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  body?: unknown,
): Promise<Response> {
  return fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/**
 * The message to show for a failed API call. The API's messages for refusals and conflicts are
 * written for people; anything else (5xx, an unexpected body) gets a generic message.
 */
export async function apiErrorMessage(res: Response): Promise<string> {
  if (res.status >= 500) return API_GENERIC_ERROR;
  try {
    const parsed = errorResponseSchema.safeParse(await res.json());
    return parsed.success ? parsed.data.error.message : API_GENERIC_ERROR;
  } catch {
    return API_GENERIC_ERROR;
  }
}
