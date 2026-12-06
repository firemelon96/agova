import type { PrismaClient } from '@agova/db';
import type { EmailSender } from '@agova/notifications';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PERSON_NAME_MAX_LENGTH,
  personNameSchema,
} from '@agova/validation';
import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import {
  EMAIL_VERIFICATION_TTL_SECONDS,
  passwordResetEmail,
  RESET_PASSWORD_TOKEN_TTL_SECONDS,
  verificationEmail,
} from './emails';
import { isGoogleEmailTrusted } from './providers';
import { revokeResetLinks } from './reset-links';

/** A session lasts this long after it was last refreshed: 7 days without use signs you out. */
export const SESSION_EXPIRES_IN_SECONDS = 7 * 24 * 60 * 60;

/** A session in use is refreshed (expiry moved forward, cookie re-sent) at most once a day. */
export const SESSION_UPDATE_AGE_SECONDS = 24 * 60 * 60;

/** Which account email failed to send. */
export type AuthEmailKind = 'password-reset' | 'verification';

/** A Google OAuth web client (ADR-0011). The secret lives only in environment variables. */
export interface GoogleClient {
  clientId: string;
  clientSecret: string;
}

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
  /** Enables "Continue with Google" when set (ADR-0011). */
  google?: GoogleClient | undefined;
}

/**
 * Checks a user's name before Better Auth saves it, on every route that creates or updates a user
 * (ADR-0012): trimmed, 1–100 characters, one line. The database checks the same rules.
 */
function withValidName<T extends { name?: unknown }>(user: T): { data: T } {
  if (user.name === undefined) return { data: user };
  const parsed = personNameSchema.safeParse(user.name);
  if (!parsed.success) {
    throw APIError.from('BAD_REQUEST', {
      code: 'INVALID_NAME',
      message: `Names must be 1–${PERSON_NAME_MAX_LENGTH} characters, on one line.`,
    });
  }
  return { data: { ...user, name: parsed.data } };
}

/** Removes the provider ID token from an account write: AGOVA never needs it (ADR-0011). */
function withoutIdToken<T extends Record<string, unknown>>(account: T): { data: T } {
  return { data: 'idToken' in account ? { ...account, idToken: null } : account };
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
  google,
}: AuthOptions) {
  return betterAuth({
    database: prismaAdapter(db, { provider: 'postgresql' }),
    secret,
    baseURL,
    trustedOrigins,
    // Sliding sessions (ADR-0009, review L2): the API forwards the refreshed cookie, and the web
    // app's proxy asks for it on dashboard page loads, so the browser's cookie moves with the
    // database expiry. Do not enable `cookieCache`: ownership transfer reads `session.createdAt`
    // from the database (ADR-0012).
    session: {
      expiresIn: SESSION_EXPIRES_IN_SECONDS,
      updateAge: SESSION_UPDATE_AGE_SECONDS,
    },
    emailAndPassword: {
      enabled: true,
      // Invite-only until an email provider exists: accounts are created by an operator
      // (createCredentialUser). This also blocks Better Auth's server-side sign-up endpoint.
      disableSignUp: true,
      // The same limits the web forms check (packages/validation), so their messages match.
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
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
    // Google sign-in (ADR-0011): signs in existing users only, asks only for the default
    // `openid email profile` scopes, and never requests offline access.
    socialProviders: google
      ? {
          google: {
            clientId: google.clientId,
            clientSecret: google.clientSecret,
            disableSignUp: true,
            // Only the redirect flow (state, PKCE, callback) may sign in. The ID-token route
            // would accept any Google ID token for this client, with an optional nonce.
            disableIdTokenSignIn: true,
            // Shared computers are common at front desks: always let the user pick an account.
            prompt: 'select_account',
            // Linking relies on emailVerified, so count it only where Google is authoritative
            // for the address: Gmail and Google Workspace (ADR-0011).
            mapProfileToUser: (profile) => ({ emailVerified: isGoogleEmailTrusted(profile) }),
          },
        }
      : {},
    account: {
      // Provider access tokens are stored encrypted; AGOVA does not call Google APIs.
      encryptOAuthTokens: true,
      accountLinking: {
        enabled: true,
        // Never trust a provider's email without its own verification flag: a trusted provider
        // would skip that check and could take over the account with a matching email.
        trustedProviders: [],
        allowDifferentEmails: false,
        // An invited user (email not verified yet, no password) may accept the invitation by
        // signing in with Google; a Google-verified matching email then marks theirs verified.
        // Safe only because no unverified user has a password someone else chose: nobody can sign
        // up, and accounts are created without a password by the operator (ADR-0011) or by an
        // organization owner or admin inviting someone (ADR-0012). The invitee sets the password
        // through the emailed link. If password sign-up, `user.changeEmail`, a way to create a
        // user with a password, or a user-creating plugin (admin, magic link, email OTP) is ever
        // enabled, set this back to true in the same change.
        requireLocalEmailVerified: false,
      },
    },
    databaseHooks: {
      user: {
        create: { before: (user) => Promise.resolve(withValidName(user)) },
        update: { before: (user) => Promise.resolve(withValidName(user)) },
      },
      account: {
        create: {
          before: (account) => Promise.resolve(withoutIdToken(account)),
          // Connecting Google proves control of the inbox another way, so outstanding
          // invitation and password-reset links stop working (ADR-0011).
          after: async (account) => {
            if (account.providerId !== 'credential') {
              await revokeResetLinks(db, account.userId);
            }
          },
        },
        update: { before: (account) => Promise.resolve(withoutIdToken(account)) },
        delete: {
          // Disconnecting Google ends the user's other sessions, which may have been started
          // through that Google account (ADR-0011). The session that disconnected it stays.
          after: async (account, context) => {
            if (account.providerId === 'credential') return;
            const current = context?.context.session?.session.token;
            await db.session.deleteMany({
              where: { userId: account.userId, ...(current ? { token: { not: current } } : {}) },
            });
          },
        },
      },
    },
    // Errors that happen before Better Auth knows where to send the user (such as an invalid
    // OAuth state) go back to the sign-in page instead of Better Auth's own error page.
    onAPIError: { errorURL: `${baseURL}/sign-in` },
    // Anyone could call this endpoint to email any unverified address and use up the email
    // quota. Signing in with the correct password re-sends the link instead (ADR-0010).
    // AGOVA never calls Google APIs, so the routes that hand provider tokens to the browser are
    // closed too: encryption at rest is then the only place those tokens exist (ADR-0011).
    // No page lets users change their profile yet, so `/update-user` (name and image) is closed
    // too (owner decision, ADR-0012). Reopen it with the profile page; names stay checked by the
    // user hooks above and the database.
    disabledPaths: [
      '/update-user',
      '/send-verification-email',
      '/get-access-token',
      '/refresh-token',
      '/account-info',
    ],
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

export { enabledProviders, isGoogleEmailTrusted, type GoogleEmailClaims } from './providers';
export { listSignInMethods, type SignInMethod } from './sign-in-methods';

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
  type InvitationOrganization,
  RESET_PASSWORD_TOKEN_TTL_SECONDS,
} from './emails';
export {
  hasAcceptedInvitation,
  INVITATION_CALLBACK_PATH,
  InvitationAlreadyAcceptedError,
  inviteUser,
  resendInvitation,
  UserNotFoundError,
  type InvitedUser,
} from './invite';
