import type { Auth } from './index';

export interface NewCredentialUser {
  email: string;
  name: string;
  password: string;
  /** Defaults to false: the user must verify by email before signing in (ADR-0010). */
  emailVerified?: boolean;
}

export interface CreatedUser {
  id: string;
  email: string;
  name: string;
}

export class UserAlreadyExistsError extends Error {
  constructor() {
    super('A user with this email already exists');
    this.name = 'UserAlreadyExistsError';
  }
}

export class InvalidPasswordLengthError extends Error {
  constructor(min: number, max: number) {
    super(`Password must be between ${min} and ${max} characters`);
    this.name = 'InvalidPasswordLengthError';
  }
}

/**
 * Creates an email/password account with a known password. Used by tests and seeding; operators
 * invite users by email instead (`inviteUser`, ADR-0010).
 *
 * Better Auth's `disableSignUp` also blocks its server-side sign-up endpoint, so this mirrors what
 * that endpoint does in 1.7.29 (`api/routes/sign-up`): normalize the email, hash the password with
 * the configured hasher, create the user, then link a `credential` account holding the hash. It
 * uses Better Auth's internal adapter; re-check it against the sign-up route on every upgrade.
 *
 * The two writes are not in one transaction (Better Auth does not export its transaction helper),
 * so a failed account link deletes the new user again.
 */
export async function createCredentialUser(
  auth: Auth,
  { email, name, password, emailVerified = false }: NewCredentialUser,
): Promise<CreatedUser> {
  const ctx = await auth.$context;
  const { minPasswordLength, maxPasswordLength } = ctx.password.config;
  if (password.length < minPasswordLength || password.length > maxPasswordLength) {
    throw new InvalidPasswordLengthError(minPasswordLength, maxPasswordLength);
  }

  const normalizedEmail = email.trim().toLowerCase();
  if (await ctx.internalAdapter.findUserByEmail(normalizedEmail)) {
    throw new UserAlreadyExistsError();
  }

  const hash = await ctx.password.hash(password);
  const user = await ctx.internalAdapter.createUser(
    { email: normalizedEmail, name: name.trim(), emailVerified },
    { method: 'email-password' },
  );
  try {
    await ctx.internalAdapter.linkAccount({
      userId: user.id,
      providerId: 'credential',
      accountId: user.id,
      password: hash,
    });
  } catch (err) {
    await ctx.internalAdapter.deleteUser(user.id);
    throw err;
  }
  return { id: user.id, email: user.email, name: user.name };
}
