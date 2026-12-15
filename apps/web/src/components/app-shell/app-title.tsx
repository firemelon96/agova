'use client';

import type { OrganizationAction, OrganizationPlan } from '@agova/validation';
import { usePathname } from 'next/navigation';
import { activeSection, organizationSections } from '@/lib/organization-sections';

/** The top bar's breadcrumb: the organization and the section the page is in; else the title. */
export function AppTitle({
  current,
  fallback,
}: {
  current: {
    organization: { id: string; name: string; plan: OrganizationPlan };
    permissions: OrganizationAction[];
  } | null;
  fallback: string;
}) {
  const pathname = usePathname();
  if (!current || !pathname.startsWith('/o/')) {
    return <span className="truncate text-sm font-medium">{fallback}</span>;
  }
  const sections = organizationSections(
    current.organization.id,
    current.permissions,
    current.organization.plan,
  );
  const key = activeSection(pathname, sections);
  const section = sections.find((s) => s.key === key && s.key !== 'overview');
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1.5 text-sm">
        <li className={section ? 'truncate text-muted-foreground' : 'truncate font-medium'}>
          {current.organization.name}
        </li>
        {section && (
          <>
            <li aria-hidden="true" className="text-muted-foreground">
              /
            </li>
            <li className="shrink-0 font-medium" aria-current="page">
              {section.label}
            </li>
          </>
        )}
      </ol>
    </nav>
  );
}
