import { z } from 'zod';

/** Stable, machine-readable error codes. Add codes deliberately; clients may depend on them. */
export const errorCodeSchema = z.enum([
  'BAD_REQUEST',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'PAYLOAD_TOO_LARGE',
  'RATE_LIMITED',
  /** The action needs a recent sign-in (ADR-0012: transferring ownership). */
  'REAUTH_REQUIRED',
  /** A service AGOVA depends on, such as the payment gateway, could not be reached (503). */
  'UNAVAILABLE',
  'INTERNAL_ERROR',
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

/** Standard error envelope returned by every API error response. */
export const errorResponseSchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    message: z.string(),
    requestId: z.string().optional(),
  }),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
