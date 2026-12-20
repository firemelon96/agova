import { apiErrorMessage, API_NETWORK_ERROR } from './api-client';

/** The name in `content-disposition: attachment; filename="..."`, or `fallback`. */
export function attachmentName(header: string | null, fallback: string): string {
  const name = header?.match(/filename="([^"/\\]+)"/)?.[1];
  return name ?? fallback;
}

/**
 * Downloads a file the API makes (a CSV), through the web app's origin with the session cookie.
 * Fetched first, so a refusal (such as too many bookings) is shown as a message instead of
 * opening an error page. Resolves to null when the file was saved, or to the message to show.
 */
export async function downloadFile(
  path: `/api/v1/${string}`,
  fallbackName: string,
): Promise<string | null> {
  let res: Response;
  try {
    res = await fetch(path);
  } catch {
    return API_NETWORK_ERROR;
  }
  if (!res.ok) return apiErrorMessage(res);
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = attachmentName(res.headers.get('content-disposition'), fallbackName);
  document.body.append(link);
  link.click();
  link.remove();
  // After the click has started the download.
  setTimeout(() => URL.revokeObjectURL(url), 0);
  return null;
}
