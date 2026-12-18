'use client';

import type { OrganizationAction, OrganizationPlan } from '@agova/validation';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { breadcrumb, organizationSections } from '@/lib/organization-sections';

/**
 * The top bar's breadcrumb (Current app board, TopBar): the organization, the section the page is
 * in, and the page below it, the section then a link back; else the title.
 */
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
  const crumb = breadcrumb(pathname, current.organization.id, sections);
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1.5 text-sm">
        <li className={crumb ? 'truncate text-muted-foreground' : 'truncate font-medium'}>
          {current.organization.name}
        </li>
        {crumb && (
          <>
            <li aria-hidden="true" className="text-muted-foreground">
              /
            </li>
            {crumb.page ? (
              <>
                <li className="shrink-0">
                  <Link
                    href={crumb.section.href}
                    className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    {crumb.section.label}
                  </Link>
                </li>
                <li aria-hidden="true" className="text-muted-foreground">
                  /
                </li>
                <li className="truncate font-medium" aria-current="page">
                  {crumb.page}
                </li>
              </>
            ) : (
              <li className="shrink-0 font-medium" aria-current="page">
                {crumb.section.label}
              </li>
            )}
          </>
        )}
      </ol>
    </nav>
  );
}
