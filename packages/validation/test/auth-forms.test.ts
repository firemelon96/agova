import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  changePasswordFormSchema,
  forgotPasswordFormSchema,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  resetPasswordFormSchema,
  signInFormSchema,
} from '../src/auth-forms';

/** Field path → first message, the way a form shows them. */
function errorsOf(schema: z.ZodType, input: unknown): Record<string, string> {
  const result = schema.safeParse(input);
  if (result.success) return {};
  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.');
    errors[key] ??= issue.message;
  }
  return errors;
}

const good = 'correct-horse';

describe('signInFormSchema', () => {
  it('accepts an email and any password, trimming the email', () => {
    expect(signInFormSchema.parse({ email: '  ana@example.test ', password: 'x' })).toEqual({
      email: 'ana@example.test',
      password: 'x',
    });
  });

  it('asks for both fields, and a valid email', () => {
    expect(errorsOf(signInFormSchema, { email: '', password: '' })).toEqual({
      email: 'Enter your email.',
      password: 'Enter your password.',
    });
    expect(errorsOf(signInFormSchema, { email: 'ana', password: 'x' })).toEqual({
      email: 'Enter a valid email address.',
    });
  });

  it('does not reveal the password length rules', () => {
    expect(errorsOf(signInFormSchema, { email: 'ana@example.test', password: 'short' })).toEqual(
      {},
    );
  });
});

describe('forgotPasswordFormSchema', () => {
  it('needs a valid email', () => {
    expect(errorsOf(forgotPasswordFormSchema, { email: '   ' })).toEqual({
      email: 'Enter your email.',
    });
    expect(errorsOf(forgotPasswordFormSchema, { email: 'ana@' })).toEqual({
      email: 'Enter a valid email address.',
    });
    expect(errorsOf(forgotPasswordFormSchema, { email: 'ana@example.test' })).toEqual({});
  });
});

describe('resetPasswordFormSchema', () => {
  it('accepts matching passwords within the limits', () => {
    expect(errorsOf(resetPasswordFormSchema, { newPassword: good, confirm: good })).toEqual({});
    const longest = 'x'.repeat(PASSWORD_MAX_LENGTH);
    expect(errorsOf(resetPasswordFormSchema, { newPassword: longest, confirm: longest })).toEqual(
      {},
    );
  });

  it('enforces the length limits', () => {
    const short = 'x'.repeat(PASSWORD_MIN_LENGTH - 1);
    expect(errorsOf(resetPasswordFormSchema, { newPassword: short, confirm: short })).toEqual({
      newPassword: 'Use at least 8 characters.',
    });
    const long = 'x'.repeat(PASSWORD_MAX_LENGTH + 1);
    expect(errorsOf(resetPasswordFormSchema, { newPassword: long, confirm: long })).toEqual({
      newPassword: 'Use at most 128 characters.',
    });
  });

  it('shows a mismatch on the confirm field', () => {
    expect(errorsOf(resetPasswordFormSchema, { newPassword: good, confirm: `${good}!` })).toEqual({
      confirm: 'The passwords do not match.',
    });
  });

  it('asks for the confirmation', () => {
    expect(errorsOf(resetPasswordFormSchema, { newPassword: good, confirm: '' })).toEqual({
      confirm: 'Confirm your new password.',
    });
  });
});

describe('changePasswordFormSchema', () => {
  it('accepts a current password and a matching new one', () => {
    expect(
      errorsOf(changePasswordFormSchema, {
        currentPassword: 'old',
        newPassword: good,
        confirm: good,
      }),
    ).toEqual({});
  });

  it('asks for every field', () => {
    expect(
      errorsOf(changePasswordFormSchema, { currentPassword: '', newPassword: '', confirm: '' }),
    ).toEqual({
      currentPassword: 'Enter your password.',
      newPassword: 'Use at least 8 characters.',
      confirm: 'Confirm your new password.',
    });
  });

  it('shows a mismatch on the confirm field', () => {
    expect(
      errorsOf(changePasswordFormSchema, {
        currentPassword: 'old',
        newPassword: good,
        confirm: 'different-pass',
      }),
    ).toEqual({ confirm: 'The passwords do not match.' });
  });
});
