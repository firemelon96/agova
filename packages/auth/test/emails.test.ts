import { describe, expect, it } from 'vitest';
import { passwordResetEmail } from '../src/emails';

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
