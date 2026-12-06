import { describe, expect, it } from 'vitest';
import { invitationEmail, passwordResetEmail, verificationEmail } from '../src/emails';

describe('passwordResetEmail', () => {
  const url = 'http://localhost:3000/api/auth/reset-password/abc?callbackURL=%2Freset-password';

  it('addresses the user and contains the link on its own line', () => {
    const email = passwordResetEmail('person@example.test', url);
    expect(email.to).toBe('person@example.test');
    expect(email.subject).toBe('Reset your AGOVA password');
    expect(email.text.split('\n')).toContain(url);
  });

  it('states the expiry, single use, sign-out, and what to do if unrequested', () => {
    const { text } = passwordResetEmail('person@example.test', url);
    expect(text).toContain('expires in 1 hour');
    expect(text).toContain('works only once');
    expect(text).toContain('signs you out on every device');
    expect(text).toContain('If you did not ask for this');
  });
});

describe('invitationEmail', () => {
  const url =
    'http://localhost:3000/api/auth/reset-password/abc?callbackURL=%2Freset-password%3Finvite%3D1';

  it('greets the invitee and contains the link on its own line', () => {
    const email = invitationEmail('person@example.test', 'Ana', url);
    expect(email.to).toBe('person@example.test');
    expect(email.subject).toBe("You're invited to AGOVA");
    expect(email.text).toContain('Hello Ana,');
    expect(email.text).toContain('(person@example.test)');
    expect(email.text.split('\n')).toContain(url);
  });

  it('states the 72-hour expiry, single use, and what to do if unexpected', () => {
    const { text } = invitationEmail('person@example.test', 'Ana', url);
    expect(text).toContain('expires in 72 hours');
    expect(text).toContain('works only once');
    expect(text).toContain('If you were not expecting this invitation');
  });
});

describe('verificationEmail', () => {
  const url =
    'http://localhost:3000/api/auth/verify-email?token=abc&callbackURL=%2Fsign-in%3Fverified%3D1';

  it('contains the link on its own line, the expiry, and the password warning', () => {
    const email = verificationEmail('person@example.test', url);
    expect(email.to).toBe('person@example.test');
    expect(email.subject).toBe('Verify your AGOVA email');
    expect(email.text.split('\n')).toContain(url);
    expect(email.text).toContain('expires in 1 hour');
    expect(email.text).toContain('If that was not you, reset your password');
  });
});
