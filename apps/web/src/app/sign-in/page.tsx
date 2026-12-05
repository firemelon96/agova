import Link from 'next/link';
import { SignInForm } from './sign-in-form';

export const metadata = { title: 'Sign in · AGOVA' };

interface SignInPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function SignInPage({ searchParams }: SignInPageProps) {
  const { reset } = await searchParams;
  return (
    <main>
      <h1>Sign in to AGOVA</h1>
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
