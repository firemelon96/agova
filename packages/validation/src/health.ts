import { z } from 'zod';

/** GET /api/v1/health — liveness: the API process is running. */
export const healthResponseSchema = z.object({
  status: z.literal('ok'),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const checkStatusSchema = z.enum(['ok', 'unavailable']);

/** GET /api/v1/health/ready — readiness: dependencies the API needs are reachable. */
export const readinessResponseSchema = z.object({
  status: checkStatusSchema,
  checks: z.object({
    database: checkStatusSchema,
  }),
});
export type ReadinessResponse = z.infer<typeof readinessResponseSchema>;
