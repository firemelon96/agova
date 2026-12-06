import { AuthCard } from '@/components/auth-card';
import { Notice } from '@/components/notice';
import { TextLink } from '@/components/text-link';
import { INVALID_LINK } from '@/lib/auth-errors';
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
      <AuthCard
        title={isInvite ? 'Invitation link not valid' : 'Reset link not valid'}
        footer={<TextLink href="/forgot-password">Request a new link</TextLink>}
      >
        <Notice tone="error">{INVALID_LINK}</Notice>
        {isInvite && (
          <p className="text-sm text-muted-foreground">
            Ask your administrator to send a new invitation, or request a password link below.
          </p>
        )}
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title={isInvite ? 'Set your password' : 'Choose a new password'}
      description={
        isInvite
          ? 'Welcome to AGOVA. Choose a password to finish setting up your account.'
          : undefined
      }
    >
      <ResetPasswordForm token={token} isInvite={isInvite} />
    </AuthCard>
  );
}
