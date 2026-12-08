import type { OrganizationAction, OrganizationSummary } from '@agova/validation';
import Link from 'next/link';
import { OrganizationSwitcher } from '@/components/organization-switcher';
import { cn } from '@/lib/utils';

interface OrganizationHeaderProps {
  organization: { id: string; name: string };
  organizations: OrganizationSummary[];
  permissions: OrganizationAction[];
  current:
    'overview' | 'bookings' | 'departures' | 'services' | 'members' | 'payments' | 'public-page';
}

/**
 * The organization's name, switcher, and section links (ADR-0012). Sections the member's role
 * cannot use are not shown; the API refuses them anyway.
 */
export function OrganizationHeader({
  organization,
  organizations,
  permissions,
  current,
}: OrganizationHeaderProps) {
  const base = `/o/${organization.id}`;
  const sections = [
    { key: 'overview', label: 'Overview', href: base, show: true },
    {
      key: 'bookings',
      label: 'Bookings',
      href: `${base}/bookings`,
      show: permissions.includes('bookings:manage'),
    },
    { key: 'departures', label: 'Departures', href: `${base}/departures`, show: true },
    { key: 'services', label: 'Services', href: `${base}/services`, show: true },
    // Every member may read the public page settings; the owner and admins edit them.
    { key: 'public-page', label: 'Public page', href: `${base}/public-page`, show: true },
    {
      key: 'members',
      label: 'Members',
      href: `${base}/members`,
      show: permissions.includes('members:view'),
    },
    {
      key: 'payments',
      label: 'Payments',
      href: `${base}/payments`,
      show: permissions.includes('gateway:manage'),
    },
  ].filter((s) => s.show);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1
          data-testid="organization-name"
          className="text-2xl font-semibold tracking-tight break-words"
        >
          {organization.name}
        </h1>
        <OrganizationSwitcher current={organization} organizations={organizations} />
      </div>
      {sections.length > 1 && (
        <nav aria-label="Organization" className="overflow-x-auto border-b">
          <ul className="-mb-px flex gap-4 text-sm font-medium whitespace-nowrap">
            {sections.map((section) => {
              const active = section.key === current;
              return (
                <li key={section.key}>
                  <Link
                    href={section.href}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'inline-block rounded-t-sm border-b-2 px-1 py-2 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
                      active
                        ? 'border-primary text-foreground'
                        : 'border-transparent text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {section.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
    </div>
  );
}
