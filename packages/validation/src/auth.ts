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
