import type { CurrentUser } from './current-user';

/** The pages for signed-out people that send someone already signed in elsewhere. */
export type SignedOutPage = 'sign-in' | 'forgot-password';

/**
 * Where a signed-in visitor of a signed-out page goes instead, or null to show the page. The
 * session is the API's answer, not the cookie; when the API cannot answer, the page shows.
 * `/sign-in?reauth=1` always shows: actions that need a recent sign-in (ownership transfer,
 * PayMongo keys) sign out and send the person there, and a slow sign-out must not bounce them.
 */
export function signedInRedirect(
  page: SignedOutPage,
  me: CurrentUser['state'],
  params: Record<string, string | string[] | undefined> = {},
): string | null {
  if (me !== 'signed-in') return null;
  if (page === 'sign-in') return params['reauth'] === '1' ? null : '/start';
  // Signed in, the password is changed from the account page.
  return '/account';
}
