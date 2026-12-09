import { AuthCard } from '@/components/auth-card';
import { GoogleSignInButton } from '@/components/google-button';
import { Notice } from '@/components/notice';
import { TextLink } from '@/components/text-link';
import { INVALID_LINK } from '@/lib/auth-errors';
import { getAuthProviders } from '@/lib/auth-providers';
import { getServerEnv } from '../../../env';
import { ResetPasswordForm } from './reset-password-form';

// next.config.ts also sends Referrer-Policy: no-referrer for this page, because its URL
// carries a single-use token (ADR-0010).
export const metadata = { title: 'Choose a new password · Kumpas', referrer: 'no-referrer' };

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

  // An invitee may accept with Google instead of choosing a password (ADR-0011).
  const offerGoogle = isInvite && (await getAuthProviders(getServerEnv().API_INTERNAL_URL)).google;

  return (
    <AuthCard
      title={isInvite ? 'Set your password' : 'Choose a new password'}
      description={
        isInvite
          ? offerGoogle
            ? 'Welcome to Kumpas. Continue with Google, or choose a password, to finish setting up your account.'
            : 'Welcome to Kumpas. Choose a password to finish setting up your account.'
          : undefined
      }
    >
      {offerGoogle && (
        <>
          <GoogleSignInButton />
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            or set a password
            <span className="h-px flex-1 bg-border" />
          </div>
        </>
      )}
      <ResetPasswordForm token={token} isInvite={isInvite} />
    </AuthCard>
  );
}
