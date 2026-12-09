import type { OrganizationSummary } from '@agova/validation';
import { Notice } from '@/components/notice';
import { TextLink } from '@/components/text-link';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { roleLabel } from '@/lib/organizations';

/** The organizations the user belongs to (ADR-0012). `null` means they could not be loaded. */
export function OrganizationsCard({
  organizations,
}: {
  organizations: OrganizationSummary[] | null;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Organizations</h2>
        </CardTitle>
        <CardDescription>The businesses you work with in Kumpas.</CardDescription>
      </CardHeader>
      <CardContent>
        {organizations === null ? (
          <Notice tone="error">
            We could not load your organizations right now. Please try again shortly.
          </Notice>
        ) : organizations.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            You do not belong to an organization yet. Your Kumpas contact adds you when your
            business is set up.
          </p>
        ) : (
          <ul data-testid="organization-list" className="grid divide-y text-sm">
            {organizations.map((organization) => (
              <li
                key={organization.id}
                className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <TextLink href={`/o/${organization.id}`} className="min-w-0 truncate">
                  {organization.name}
                </TextLink>
                <Badge variant="outline">{roleLabel(organization.role)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
