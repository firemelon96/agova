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
  const { token, error } = await searchParams;

  if (typeof token !== 'string' || token === '' || error !== undefined) {
    return (
      <main>
        <h1>Reset link not valid</h1>
        <p role="alert">{INVALID_LINK}</p>
        <p>
          <Link href="/forgot-password">Request a new link</Link>
        </p>
      </main>
    );
  }

  return (
    <main>
      <h1>Choose a new password</h1>
      <ResetPasswordForm token={token} />
    </main>
  );
}
