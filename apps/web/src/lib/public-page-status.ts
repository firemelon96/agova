// Whether the business's public page takes bookings now, for the top bar's public page button
// (Current app board, TopBar): a published website, or at least one published service. Null when
// the answer is not known (the reads failed), so the button claims neither.

export function publicPageLive(
  websiteLive: boolean | null,
  serviceStatuses: readonly string[] | null,
): boolean | null {
  if (websiteLive === true) return true;
  if (serviceStatuses?.includes('PUBLISHED')) return true;
  if (websiteLive === null || serviceStatuses === null) return null;
  return false;
}

/** The page's address as the menu shows it: host and path, no scheme ("kumpas.ph/b/el-nido"). */
export function displayAddress(url: string): string {
  return url.replace(/^https?:\/\//, '');
}
