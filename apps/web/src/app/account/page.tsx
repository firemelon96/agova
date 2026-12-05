import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getServerEnv } from '../../env';
import { getCurrentUser } from '../../lib/current-user';
import { ChangePasswordForm } from './change-password-form';
import { SignOutButton } from './sign-out-button';

export const metadata = { title: 'Account · AGOVA' };

export default async function AccountPage() {
  const cookieHeader = (await headers()).get('cookie');
  const current = await getCurrentUser(getServerEnv().API_INTERNAL_URL, cookieHeader);

  if (current.state === 'signed-out') {
    redirect('/sign-in');
  }

  if (current.state === 'unavailable') {
    return (
      <main>
        <h1>Account</h1>
        <p role="alert">We could not load your account right now. Please try again shortly.</p>
      </main>
    );
  }

  return (
    <main>
      <h1>Account</h1>
      <dl>
        <dt>Name</dt>
        <dd data-testid="account-name">{current.user.name}</dd>
        <dt>Email</dt>
        <dd data-testid="account-email">{current.user.email}</dd>
      </dl>
      <SignOutButton />
      <ChangePasswordForm />
    </main>
  );
}
