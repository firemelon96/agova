import { z } from 'zod';

// Form schemas for the sign-in and password pages. They give users quick, consistent messages in
// the browser; Better Auth checks the same rules again on the API, which decides.

/** Password length limits. Passed to Better Auth too, so the browser and the API agree. */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

const email = z
  .string()
  .trim()
  .min(1, { error: 'Enter your email.' })
  .pipe(z.email({ error: 'Enter a valid email address.' }));

/** An existing password: only required, so sign-in never reveals the length rules. */
const currentPassword = z.string().min(1, { error: 'Enter your password.' });

const newPassword = z
  .string()
  .min(PASSWORD_MIN_LENGTH, { error: `Use at least ${PASSWORD_MIN_LENGTH} characters.` })
  .max(PASSWORD_MAX_LENGTH, { error: `Use at most ${PASSWORD_MAX_LENGTH} characters.` });

const confirm = z.string().min(1, { error: 'Confirm your new password.' });

const PASSWORDS_DIFFER = 'The passwords do not match.';

export const signInFormSchema = z.object({ email, password: currentPassword });
export type SignInForm = z.infer<typeof signInFormSchema>;

export const forgotPasswordFormSchema = z.object({ email });
export type ForgotPasswordForm = z.infer<typeof forgotPasswordFormSchema>;

/** Setting a password from a reset or invitation link. */
export const resetPasswordFormSchema = z
  .object({ newPassword, confirm })
  .refine((form) => form.newPassword === form.confirm, {
    error: PASSWORDS_DIFFER,
    path: ['confirm'],
  });
export type ResetPasswordForm = z.infer<typeof resetPasswordFormSchema>;

export const changePasswordFormSchema = z
  .object({ currentPassword, newPassword, confirm })
  .refine((form) => form.newPassword === form.confirm, {
    error: PASSWORDS_DIFFER,
    path: ['confirm'],
  });
export type ChangePasswordForm = z.infer<typeof changePasswordFormSchema>;
