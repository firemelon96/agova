import { AuthCard } from '@/components/auth-card';
import { GoogleSignInButton } from '@/components/google-button';
import { Notice } from '@/components/notice';
import { oauthErrorMessage } from '@/lib/auth-errors';
import { getAuthProviders } from '@/lib/auth-providers';
import { getServerEnv } from '../../../env';
import { SignInForm } from './sign-in-form';

export const metadata = { title: 'Sign in · AGOVA' };

interface SignInPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function SignInPage({ searchParams }: SignInPageProps) {
  const { reset, invite, verified, reauth, error } = await searchParams;
  const providers = await getAuthProviders(getServerEnv().API_INTERNAL_URL);
  return (
    <AuthCard
      title="Sign in to AGOVA"
      description="Welcome back. Sign in to manage your business."
      footer={<p>AGOVA accounts are invite-only for now. Ask your administrator for access.</p>}
    >
      {verified === '1' && error === undefined && (
        <Notice tone="success">Email verified. Sign in to continue.</Notice>
      )}
      {verified === '1' && error !== undefined && (
        <Notice tone="error">
          That verification link is invalid or has expired. Sign in again to get a new one.
        </Notice>
      )}
      {invite === 'accepted' && (
        <Notice tone="success">Your password is set. Sign in to continue.</Notice>
      )}
      {reset === 'success' && (
        <Notice tone="success">Your password was changed. Sign in with your new password.</Notice>
      )}
      {/* Sent here by an action that needs a recent sign-in, such as transferring ownership. */}
      {reauth === '1' && (
        <Notice tone="info">
          For your security, sign in again. Then go back to the organization to continue.
        </Notice>
      )}
      {/* A failed Google sign-in returns here with ?error=<code> (ADR-0011). */}
      {verified !== '1' && typeof error === 'string' && (
        <Notice tone="error">{oauthErrorMessage(error)}</Notice>
      )}
      {providers.google && (
        <>
          <GoogleSignInButton />
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            or sign in with email
            <span className="h-px flex-1 bg-border" />
          </div>
        </>
      )}
      <SignInForm />
    </AuthCard>
  );
}
