import { z } from 'zod';

// An organization's own payment gateway account (ADR-0005, PD-006): connected by its owner.
// Secret keys go in requests only; responses show their last 4 characters.

export const gatewayProviderSchema = z.enum(['PAYMONGO']);
export const gatewayModeSchema = z.enum(['TEST', 'LIVE']);
export type GatewayModeName = z.infer<typeof gatewayModeSchema>;

const KEY_MAX_LENGTH = 200;

function payMongoKey(prefix: 'pk' | 'sk', label: string) {
  return z
    .string()
    .trim()
    .min(1, `Enter your PayMongo ${label}.`)
    .max(KEY_MAX_LENGTH, `Use at most ${KEY_MAX_LENGTH} characters.`)
    .regex(
      new RegExp(`^${prefix}_(test|live)_[A-Za-z0-9]{8,}$`),
      `This does not look like a PayMongo ${label} (${prefix}_test_… or ${prefix}_live_…).`,
    );
}

/** PUT /api/v1/organizations/:organizationId/payment-gateway (owner only, recent sign-in). */
export const connectGatewayRequestSchema = z
  .strictObject({
    publicKey: payMongoKey('pk', 'public key'),
    secretKey: payMongoKey('sk', 'secret key'),
  })
  .superRefine(({ publicKey, secretKey }, ctx) => {
    if (publicKey.slice(3, 7) !== secretKey.slice(3, 7)) {
      ctx.addIssue({
        code: 'custom',
        path: ['publicKey'],
        message: 'Use the public and secret keys of the same mode (both test or both live).',
      });
    }
  });
export type ConnectGatewayRequest = z.input<typeof connectGatewayRequestSchema>;

export const connectedGatewaySchema = z.object({
  provider: gatewayProviderSchema,
  mode: gatewayModeSchema,
  publicKey: z.string(),
  /** The secret key is never sent back; this identifies it. */
  secretKeyLast4: z.string().length(4),
  connectedAt: z.iso.datetime(),
  connectedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
});
export type ConnectedGateway = z.infer<typeof connectedGatewaySchema>;

/** GET, and the answer to PUT: the connected account, or null. */
export const gatewayResponseSchema = z.object({
  gateway: connectedGatewaySchema.nullable(),
  /** False when this server has no PAYMENT_KEYS_SECRET: nothing can be connected. */
  available: z.boolean(),
  /** False on a production server, which takes live keys only (owner decision, ADR-0005). */
  testKeysAllowed: z.boolean(),
  /**
   * Whether the person asking connected the account. False after an ownership transfer: the
   * deposits still go to the previous owner's account (owner decision, 2026-12-07; ADR-0005).
   */
  connectedByYou: z.boolean(),
});
export type GatewayResponse = z.infer<typeof gatewayResponseSchema>;
