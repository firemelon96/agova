import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { GOOGLE_CONNECTED, linkErrorMessage } from '@/lib/auth-errors';
import { getAuthProviders } from '@/lib/auth-providers';
import { getOrganizations } from '@/lib/organizations';
import { getServerEnv } from '../../env';
import { getCurrentUser } from '../../lib/current-user';
import { AddPasswordCard } from './add-password-card';
import { ChangePasswordForm } from './change-password-form';
import { ConnectedAccounts } from './connected-accounts';
import { OrganizationsCard } from './organizations-card';
import { SignOutButton } from './sign-out-button';

export const metadata = { title: 'Account · Kumpas' };

interface AccountPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function AccountPage({ searchParams }: AccountPageProps) {
  // Read the request first: it marks the page dynamic, so the build never prerenders it or
  // needs the server environment.
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const [current, providers, organizations, { connected, error }] = await Promise.all([
    getCurrentUser(apiBaseUrl, cookieHeader),
    getAuthProviders(apiBaseUrl),
    getOrganizations(apiBaseUrl, cookieHeader),
    searchParams,
  ]);

  if (current.state === 'signed-out') {
    redirect('/sign-in');
  }

  const methods = current.state === 'signed-in' ? current.signInMethods : [];
  const googleAccountId = methods.find((m) => m.provider === 'google')?.id ?? null;
  const hasPassword = methods.some((m) => m.provider === 'password');
  // Connecting Google returns here with ?connected=google or ?error=<code> (ADR-0011).
  const notice =
    typeof error === 'string'
      ? { tone: 'error' as const, text: linkErrorMessage(error) }
      : connected === 'google' && googleAccountId
        ? { tone: 'success' as const, text: GOOGLE_CONNECTED }
        : null;

  return (
    <main className="mx-auto grid w-full max-w-2xl gap-6 px-4 py-10 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Account</h1>
      {current.state !== 'unavailable' && (
        <nav aria-label="Account sections">
          <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
            {[
              ['#profile', 'Profile'],
              ['#organizations', 'Organizations'],
              ...(providers.google || googleAccountId
                ? [['#connected-accounts', 'Connected accounts'] as const]
                : []),
              ['#password', 'Password'],
            ].map(([href, label]) => (
              <li key={href}>
                <a
                  href={href}
                  className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                >
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {current.state === 'unavailable' ? (
        <Notice tone="error">
          We could not load your account right now. Please try again shortly.
        </Notice>
      ) : (
        <>
          <Card id="profile" className="scroll-mt-20">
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
          <div id="organizations" className="scroll-mt-20">
            <OrganizationsCard
              organizations={organizations.state === 'ok' ? organizations.organizations : null}
            />
          </div>
          {(providers.google || googleAccountId) && (
            <div id="connected-accounts" className="scroll-mt-20">
              <ConnectedAccounts
                googleAccountId={googleAccountId}
                hasPassword={hasPassword}
                notice={notice}
              />
            </div>
          )}
          <div id="password" className="scroll-mt-20">
            {hasPassword ? <ChangePasswordForm /> : <AddPasswordCard email={current.user.email} />}
          </div>
        </>
      )}
    </main>
  );
}
