import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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

  return (
    <main className="mx-auto grid w-full max-w-2xl gap-6 px-4 py-10 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Account</h1>
      {current.state === 'unavailable' ? (
        <Notice tone="error">
          We could not load your account right now. Please try again shortly.
        </Notice>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>Profile</h2>
              </CardTitle>
              <CardDescription>The details your administrator set up for you.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-6">
              <dl className="grid gap-4 text-sm sm:grid-cols-2">
                <div className="grid gap-1">
                  <dt className="text-xs font-medium text-muted-foreground">Name</dt>
                  <dd data-testid="account-name" className="font-medium">
                    {current.user.name}
                  </dd>
                </div>
                <div className="grid gap-1">
                  <dt className="text-xs font-medium text-muted-foreground">Email</dt>
                  <dd data-testid="account-email" className="font-medium break-all">
                    {current.user.email}
                  </dd>
                </div>
              </dl>
              <SignOutButton />
            </CardContent>
          </Card>
          <ChangePasswordForm />
        </>
      )}
    </main>
  );
}
