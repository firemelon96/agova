import { AuthCard } from '@/components/auth-card';
import { Notice } from '@/components/notice';
import { SignInForm } from './sign-in-form';

export const metadata = { title: 'Sign in · AGOVA' };

interface SignInPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function SignInPage({ searchParams }: SignInPageProps) {
  const { reset, invite, verified, error } = await searchParams;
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
      <SignInForm />
    </AuthCard>
  );
}
