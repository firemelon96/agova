import { z } from 'zod';

/**
 * One way the user can sign in (ADR-0011). `id` is the Better Auth account id, which the
 * account page sends to `/api/auth/unlink-account` to disconnect Google.
 */
export const signInMethodSchema = z.object({
  id: z.string(),
  provider: z.enum(['password', 'google']),
});
export type SignInMethod = z.infer<typeof signInMethodSchema>;

/** GET /api/v1/me — the signed-in user. Returns 401 UNAUTHENTICATED without a valid session. */
export const meResponseSchema = z.object({
  user: z.object({
    id: z.string(),
    email: z.string(),
    name: z.string(),
  }),
  signInMethods: z.array(signInMethodSchema),
  /**
   * Whether this account may open the Kumpas dashboard (ADR-0019). Only decides whether the web
   * app shows the link: the dashboard's API checks on its own.
   */
  isOperator: z.boolean(),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

/** GET /api/v1/auth/providers — sign-in methods the web app may offer (ADR-0011). Public. */
export const authProvidersResponseSchema = z.object({
  google: z.boolean(),
});
export type AuthProvidersResponse = z.infer<typeof authProvidersResponseSchema>;
