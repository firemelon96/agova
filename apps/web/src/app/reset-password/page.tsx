import Link from 'next/link';
import { INVALID_LINK } from '../../lib/auth-errors';
import { ResetPasswordForm } from './reset-password-form';

// next.config.ts also sends Referrer-Policy: no-referrer for this page, because its URL
// carries a single-use token (ADR-0010).
export const metadata = { title: 'Choose a new password · AGOVA', referrer: 'no-referrer' };

interface ResetPasswordPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function ResetPasswordPage({ searchParams }: ResetPasswordPageProps) {
  const { token, error, invite } = await searchParams;
  // Invitation links (ADR-0010) use the same flow to set the first password.
  const isInvite = invite === '1';

  if (typeof token !== 'string' || token === '' || error !== undefined) {
    return (
      <main>
        <h1>{isInvite ? 'Invitation link not valid' : 'Reset link not valid'}</h1>
        <p role="alert">{INVALID_LINK}</p>
        {isInvite && (
          <p>Ask your administrator to send a new invitation, or request a password link below.</p>
        )}
        <p>
          <Link href="/forgot-password">Request a new link</Link>
        </p>
      </main>
    );
  }

  return (
    <main>
      <h1>{isInvite ? 'Set your password' : 'Choose a new password'}</h1>
      {isInvite && <p>Welcome to AGOVA. Choose a password to finish setting up your account.</p>}
      <ResetPasswordForm token={token} isInvite={isInvite} />
    </main>
  );
}
