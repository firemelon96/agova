import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { AuthCard } from '@/components/auth-card';
import { TextLink } from '@/components/text-link';
import { getServerEnv } from '@/env';
import { getCurrentUser } from '@/lib/current-user';
import { signedInRedirect } from '@/lib/signed-in-redirect';
import { ForgotPasswordForm } from './forgot-password-form';

export const metadata = { title: 'Forgot password · Kumpas' };

export default async function ForgotPasswordPage() {
  const me = await getCurrentUser(getServerEnv().API_INTERNAL_URL, (await headers()).get('cookie'));
  // Signed in, the password is changed on the account page.
  const elsewhere = signedInRedirect('forgot-password', me.state);
  if (elsewhere) redirect(elsewhere);
  return (
    <AuthCard
      title="Forgot your password?"
      description="Enter your account email. We will send you a link to choose a new password."
      footer={<TextLink href="/sign-in">Back to sign in</TextLink>}
    >
      <ForgotPasswordForm />
    </AuthCard>
  );
}
