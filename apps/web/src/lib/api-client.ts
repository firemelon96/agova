import { errorResponseSchema, type ErrorCode } from '@agova/validation';

export const API_GENERIC_ERROR = 'Something went wrong. Please try again.';
export const API_NETWORK_ERROR = 'Network error. Please try again.';

/**
 * Calls the API from the browser through the web app's own origin (ADR-0009). The browser adds
 * the session cookie and the Origin header, which the API checks on every write (review M4).
 */
export function apiRequest(
  path: `/api/v1/${string}`,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  body?: unknown,
): Promise<Response> {
  return fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export interface ApiError {
  /** The API's error code, when the response carried one. */
  code: ErrorCode | null;
  message: string;
}

/**
 * The error of a failed API call, for callers that react to a specific code (such as
 * REAUTH_REQUIRED). The API's messages for refusals and conflicts are written for people;
 * anything else (5xx, an unexpected body) gets a generic message and no code.
 */
export async function apiError(res: Response): Promise<ApiError> {
  if (res.status >= 500) return { code: null, message: API_GENERIC_ERROR };
  try {
    const parsed = errorResponseSchema.safeParse(await res.json());
    return parsed.success
      ? { code: parsed.data.error.code, message: parsed.data.error.message }
      : { code: null, message: API_GENERIC_ERROR };
  } catch {
    return { code: null, message: API_GENERIC_ERROR };
  }
}

/** The message to show for a failed API call. */
export async function apiErrorMessage(res: Response): Promise<string> {
  return (await apiError(res)).message;
}
