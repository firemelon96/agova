import { z } from 'zod';

/** GET /api/v1/me — the signed-in user. Returns 401 UNAUTHENTICATED without a valid session. */
export const meResponseSchema = z.object({
  user: z.object({
    id: z.string(),
    email: z.string(),
    name: z.string(),
  }),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

/** GET /api/v1/auth/providers — sign-in methods the web app may offer (ADR-0011). Public. */
export const authProvidersResponseSchema = z.object({
  google: z.boolean(),
});
export type AuthProvidersResponse = z.infer<typeof authProvidersResponseSchema>;
