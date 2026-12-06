import type { PrismaClient } from '@agova/db';
import type { EmailSender } from '@agova/notifications';
import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import {
  EMAIL_VERIFICATION_TTL_SECONDS,
  passwordResetEmail,
  RESET_PASSWORD_TOKEN_TTL_SECONDS,
  verificationEmail,
} from './emails';

/** Which account email failed to send. */
export type AuthEmailKind = 'password-reset' | 'verification';

export interface AuthOptions {
  db: PrismaClient;
  /** Signs cookies and tokens. At least 32 random characters; never commit it. */
  secret: string;
  /**
   * Public origin users visit (the web app, e.g. http://localhost:3000). The browser reaches the
   * API's /api/auth routes through the web app's rewrites, so cookies and redirects use this
   * origin (ADR-0009).
   */
  baseURL: string;
  /** Origins allowed to make state-changing auth requests (CSRF/origin check). */
  trustedOrigins: string[];
  /** Sends account email (ADR-0010). Required, so a missing sender fails loudly. */
  emailSender: EmailSender;
  /**
   * Called when an account email fails to send. Sending does not block the request, so this is
   * the only place a failure surfaces. The error never contains the link or token.
   */
  onEmailError: (error: unknown, kind: AuthEmailKind) => void;
}

/**
 * Creates the Better Auth instance. It runs only inside the API, which verifies sessions against
 * PostgreSQL on every request (ADR-0007, ADR-0009).
 */
export function createAuth({
  db,
  secret,
  baseURL,
  trustedOrigins,
  emailSender,
  onEmailError,
}: AuthOptions) {
  return betterAuth({
    database: prismaAdapter(db, { provider: 'postgresql' }),
    secret,
    baseURL,
    trustedOrigins,
    emailAndPassword: {
      enabled: true,
      // Invite-only until an email provider exists: accounts are created by an operator
      // (createCredentialUser). This also blocks Better Auth's server-side sign-up endpoint.
      disableSignUp: true,
      // An unverified account cannot sign in; signing in with the correct password emails a
      // verification link (ADR-0010).
      requireEmailVerification: true,
      // Password reset (ADR-0010). Single-use links, valid for 1 hour.
      resetPasswordTokenExpiresIn: RESET_PASSWORD_TOKEN_TTL_SECONDS,
      // A reset signs the user out on every device.
      revokeSessionsOnPasswordReset: true,
      // Opening a reset or invitation link proves the user controls the inbox (ADR-0010).
      onPasswordReset: async ({ user }) => {
        if (!user.emailVerified) {
          await db.user.update({ where: { id: user.id }, data: { emailVerified: true } });
        }
      },
      sendResetPassword: ({ user, url }) => {
        // Not awaited: the response time must not depend on the email provider, and Better Auth
        // already answers unknown emails the same way (ADR-0010).
        void emailSender
          .send(passwordResetEmail(user.email, url))
          .catch((error: unknown) => onEmailError(error, 'password-reset'));
        return Promise.resolve();
      },
    },
    emailVerification: {
      sendOnSignIn: true,
      expiresIn: EMAIL_VERIFICATION_TTL_SECONDS,
      autoSignInAfterVerification: false,
      sendVerificationEmail: ({ user, url }) => {
        // Not awaited, like password reset (ADR-0010).
        void emailSender
          .send(verificationEmail(user.email, url))
          .catch((error: unknown) => onEmailError(error, 'verification'));
        return Promise.resolve();
      },
    },
    // Anyone could call this endpoint to email any unverified address and use up the email
    // quota. Signing in with the correct password re-sends the link instead (ADR-0010).
    disabledPaths: ['/send-verification-email'],
    telemetry: { enabled: false },
    rateLimit: {
      // Better Auth enables rate limiting only when NODE_ENV=production by default. Keep it on
      // everywhere so tests exercise it. Sign-in and sign-up have a built-in stricter rule
      // (3 requests per 10 seconds per client IP and path).
      enabled: true,
      // In-process memory is correct only while the API runs as a single instance. Use shared
      // storage before scaling out (ADR-0009 production checklist).
      storage: 'memory',
      window: 10,
      max: 100,
    },
    advanced: {
      // Better Auth disables its origin and CSRF checks by default when it detects a test
      // environment (NODE_ENV=test). Keep them on everywhere so tests exercise production
      // behaviour.
      disableOriginCheck: false,
      ipAddress: {
        // The rate limiter keys requests by the client IP in X-Forwarded-For. A single value is
        // used as-is; a multi-value chain resolves to no IP (one shared bucket). Neither the web
        // proxy nor the API can tell a real value from a forged one, so in production the edge
        // reverse proxy must overwrite this header with the connecting client's address
        // (ADR-0009 production checklist).
        ipAddressHeaders: ['x-forwarded-for'],
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

export {
  createCredentialUser,
  InvalidPasswordLengthError,
  UserAlreadyExistsError,
  type CreatedUser,
  type NewCredentialUser,
} from './create-user';
export {
  EMAIL_VERIFICATION_TTL_SECONDS,
  verificationEmail,
  INVITATION_TTL_SECONDS,
  invitationEmail,
  passwordResetEmail,
  RESET_PASSWORD_TOKEN_TTL_SECONDS,
} from './emails';
export {
  INVITATION_CALLBACK_PATH,
  InvitationAlreadyAcceptedError,
  inviteUser,
  resendInvitation,
  UserNotFoundError,
  type InvitedUser,
} from './invite';
