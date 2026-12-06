import type { PrismaClient } from '@agova/db';

/** Better Auth's identifier prefix for password-reset tokens (`api/routes/password` in 1.7.29). */
export const RESET_IDENTIFIER_PREFIX = 'reset-password:';

/**
 * Matching by prefix needs plain-text identifiers, Better Auth's default
 * (`verification.storeIdentifier`). If identifiers are ever hashed, revocation stops matching:
 * the Google integration tests that open an old link after linking would then fail.
 *
 * Deletes the user's outstanding password-reset and invitation links. Invitations are reset tokens
 * (ADR-0010), so both live under the same prefix with the user id as the value.
 */
export async function revokeResetLinks(db: PrismaClient, userId: string): Promise<void> {
  await db.verification.deleteMany({
    where: { value: userId, identifier: { startsWith: RESET_IDENTIFIER_PREFIX } },
  });
}
