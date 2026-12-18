import { organizationIdSchema } from '@agova/validation';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell/app-shell';
import { AutoRefresh } from '@/components/app-shell/auto-refresh';
import { loadShell } from '@/components/app-shell/load-shell';
import { RememberOrganization } from '@/components/app-shell/remember-organization';
import { getServerEnv } from '@/env';
import { businessIcons } from '@/lib/business-icon';
import { getWebsite } from '@/lib/website';

/** The tab's icon: the business's live logo while it is viewed, else Kumpas's. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ organizationId: string }>;
}): Promise<Metadata> {
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) return {};
  const website = await getWebsite(
    getServerEnv().API_INTERNAL_URL,
    (await headers()).get('cookie'),
    organizationId,
  );
  const icons = businessIcons(website.state === 'ok' ? website.liveLogo : null);
  return icons ? { icons } : {};
}

/** Every organization page sits in the signed-in app's frame, with the organization's sections. */
export default async function OrganizationLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ organizationId: string }>;
}) {
  const { organizationId } = await params;
  // A malformed id is the page's not found; the frame then shows no organization.
  const valid = organizationIdSchema.safeParse(organizationId).success;
  const shell = await loadShell({ organizationId: valid ? organizationId : null });
  return (
    <AppShell {...shell}>
      {/* Only an organization the user belongs to is remembered. */}
      {shell.current && <RememberOrganization organizationId={shell.current.organization.id} />}
      {/* New bookings and requests show without a reload (owner request, 2026-12-18). */}
      {shell.current && <AutoRefresh />}
      {children}
    </AppShell>
  );
}
