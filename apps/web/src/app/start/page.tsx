import { Building2, Check, Plus } from 'lucide-react';
import { cookies, headers } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Notice } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getServerEnv } from '@/env';
import { getCurrentUser } from '@/lib/current-user';
import { LAST_ORGANIZATION_COOKIE, startDestination } from '@/lib/last-organization';
import { getOrganizations, roleLabel } from '@/lib/organizations';

export const metadata = { title: 'Choose an organization · Kumpas' };

/**
 * Where everyone lands after signing in (owner decisions, 2026-12-08; ADR-0012): straight into
 * their organization when they have one, otherwise a choice of their organizations. Creating one
 * is AGOVA's for now (operator command), so the button is shown but disabled.
 */
export default async function StartPage() {
  const cookieHeader = (await headers()).get('cookie');
  const apiBaseUrl = getServerEnv().API_INTERNAL_URL;
  const [me, all] = await Promise.all([
    getCurrentUser(apiBaseUrl, cookieHeader),
    getOrganizations(apiBaseUrl, cookieHeader),
  ]);
  if (me.state === 'signed-out' || all.state === 'signed-out') redirect('/sign-in');

  const organizations = all.state === 'ok' ? all.organizations : null;
  const lastId = (await cookies()).get(LAST_ORGANIZATION_COOKIE)?.value;
  const destination = organizations ? startDestination(organizations, lastId) : null;
  if (destination?.kind === 'organization') redirect(`/o/${destination.id}`);

  return (
    <main className="mx-auto grid w-full max-w-md content-start gap-6 px-4 py-12 sm:px-6">
      <Card>
        <CardHeader>
          <CardTitle>
            <h1 className="text-2xl font-semibold tracking-tight">
              {destination?.kind === 'none' ? 'Welcome to Kumpas' : 'Choose an organization'}
            </h1>
          </CardTitle>
          <CardDescription>
            {destination?.kind === 'none'
              ? 'You are not part of a business on Kumpas yet.'
              : 'Pick the business you want to work on. You can switch at any time from the menu.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {!organizations || !destination ? (
            <Notice tone="error">
              We could not load your organizations right now. Please try again shortly.
            </Notice>
          ) : destination.kind === 'none' ? (
            <p className="text-sm">
              Kumpas sets up each business for its owner, who can then invite their team. If your
              business uses Kumpas, ask its owner to invite you with the email address you signed in
              with.
            </p>
          ) : (
            <ul className="grid gap-2" data-testid="organization-choices">
              {organizations.map((organization) => {
                const last = organization.id === destination.lastId;
                return (
                  <li key={organization.id}>
                    <Link
                      href={`/o/${organization.id}`}
                      className="flex items-center gap-3 rounded-md border p-3 text-sm hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-brand text-brand-foreground">
                        <Building2 className="size-4" aria-hidden="true" />
                      </span>
                      <span className="grid min-w-0 flex-1">
                        <span className="truncate font-medium">{organization.name}</span>
                        {last && (
                          <span className="flex items-center gap-1 text-xs text-muted-foreground">
                            <Check className="size-3" aria-hidden="true" />
                            Last opened
                          </span>
                        )}
                      </span>
                      <Badge variant="outline">{roleLabel(organization.role)}</Badge>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="grid gap-1.5 border-t pt-4">
            <Button type="button" variant="outline" disabled className="justify-start">
              <Plus aria-hidden="true" />
              Create an organization
            </Button>
            <p className="text-xs text-muted-foreground">
              Coming later. For now, Kumpas sets up new businesses.
            </p>
          </div>
        </CardContent>
      </Card>
      <p className="text-center text-sm">
        <Link
          href="/account"
          className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          Your account
        </Link>
      </p>
    </main>
  );
}
