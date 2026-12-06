import type { Auth } from './index';

/** One way a user can sign in. `id` is the Better Auth account id, used to disconnect it. */
export interface SignInMethod {
  id: string;
  provider: 'password' | 'google';
}

/**
 * The user's sign-in methods (ADR-0011): a password only once one is set, and Google once
 * connected. Provider tokens and ids are never returned.
 */
export async function listSignInMethods(auth: Auth, userId: string): Promise<SignInMethod[]> {
  const ctx = await auth.$context;
  const accounts = await ctx.internalAdapter.findAccounts(userId);
  const methods: SignInMethod[] = [];
  for (const account of accounts) {
    if (account.providerId === 'credential' && account.password) {
      methods.push({ id: account.id, provider: 'password' });
    } else if (account.providerId === 'google') {
      methods.push({ id: account.id, provider: 'google' });
    }
  }
  return methods.sort((a, b) => a.provider.localeCompare(b.provider));
}
