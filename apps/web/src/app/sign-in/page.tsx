import Link from 'next/link';
import { SignInForm } from './sign-in-form';

export const metadata = { title: 'Sign in · AGOVA' };

interface SignInPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function SignInPage({ searchParams }: SignInPageProps) {
  const { reset, invite, verified, error } = await searchParams;
  return (
    <main>
      <h1>Sign in to AGOVA</h1>
      {verified === '1' && error === undefined && (
        <p role="status">Email verified. Sign in to continue.</p>
      )}
      {verified === '1' && error !== undefined && (
        <p role="alert">
          That verification link is invalid or has expired. Sign in again to get a new one.
        </p>
      )}
      {invite === 'accepted' && <p role="status">Your password is set. Sign in to continue.</p>}
      {reset === 'success' && (
        <p role="status">Your password was changed. Sign in with your new password.</p>
      )}
      <SignInForm />
      <p>
        <Link href="/forgot-password">Forgot your password?</Link>
      </p>
      <p>AGOVA accounts are invite-only for now. Ask your administrator for access.</p>
    </main>
  );
}
