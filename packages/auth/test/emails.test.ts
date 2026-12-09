import { describe, expect, it } from 'vitest';
import { invitationEmail, passwordResetEmail, verificationEmail } from '../src/emails';

describe('passwordResetEmail', () => {
  const url = 'http://localhost:3000/api/auth/reset-password/abc?callbackURL=%2Freset-password';

  it('addresses the user and contains the link on its own line', () => {
    const email = passwordResetEmail('person@example.test', url);
    expect(email.to).toBe('person@example.test');
    expect(email.subject).toBe('Reset your Kumpas password');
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
    expect(email.subject).toBe("You're invited to Kumpas");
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

  it('does not mention Google when Google sign-in is off', () => {
    const { text } = invitationEmail('person@example.test', 'Ana', url);
    expect(text).not.toContain('Google');
    expect(text).toContain('No account access is possible without the link.');
  });

  it('offers Google sign-in, with the sign-in page on its own line, when it is on', () => {
    const signIn = 'http://localhost:3000/sign-in';
    const { text } = invitationEmail('person@example.test', 'Ana', url, {
      googleSignInURL: signIn,
    });
    expect(text).toContain('If person@example.test is a Google account');
    expect(text).toContain('"Continue with Google"');
    expect(text.split('\n')).toContain(signIn);
    expect(text.split('\n')).toContain(url);
    // With Google on, the link is no longer the only way in.
    expect(text).not.toContain('No account access is possible without the link');
  });
});

describe('invitationEmail from an organization (ADR-0012)', () => {
  const url = 'http://localhost:3000/api/auth/reset-password/abc?callbackURL=%2Freset-password';

  it('names the organization and the inviter', () => {
    const { subject, text } = invitationEmail('ana@example.test', 'Ana', url, {
      organization: { name: 'Island Tours', inviterName: 'Ben' },
    });
    expect(subject).toBe('Join Island Tours on Kumpas');
    expect(text).toContain(
      'Ben invited you to join Island Tours on Kumpas with this email address (ana@example.test).',
    );
    expect(text.split('\n')).toContain(url);
    expect(text).toContain('expires in 72 hours');
  });
});

describe('verificationEmail', () => {
  const url =
    'http://localhost:3000/api/auth/verify-email?token=abc&callbackURL=%2Fsign-in%3Fverified%3D1';

  it('contains the link on its own line, the expiry, and the password warning', () => {
    const email = verificationEmail('person@example.test', url);
    expect(email.to).toBe('person@example.test');
    expect(email.subject).toBe('Verify your Kumpas email');
    expect(email.text.split('\n')).toContain(url);
    expect(email.text).toContain('expires in 1 hour');
    expect(email.text).toContain('If that was not you, reset your password');
  });
});

describe('the HTML part (shared layout)', () => {
  const url = 'http://localhost:3000/api/auth/reset-password/abc?callbackURL=%2Freset-password';

  it('gives every account email an HTML part with a button to the same link', () => {
    for (const email of [
      passwordResetEmail('person@example.test', url),
      verificationEmail('person@example.test', url),
      invitationEmail('person@example.test', 'Ana', url),
    ]) {
      expect(email.html).toContain('>Kumpas<');
      expect(email.html).toContain(`href="${url}"`);
    }
  });

  it("escapes the organization's and the inviter's names in the invitation", () => {
    const { html } = invitationEmail('person@example.test', 'Ana <b>', url, {
      organization: { name: '<script>x</script>', inviterName: '<img src=x>' },
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x>');
    expect(html).toContain('&lt;script&gt;');
  });
});
