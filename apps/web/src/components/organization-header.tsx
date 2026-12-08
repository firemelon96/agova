interface OrganizationHeaderProps {
  organization: { id: string; name: string };
}

/**
 * The organization's name, as the page title. The switcher and section links are in the signed-in
 * app's sidebar (ADR-0012).
 */
export function OrganizationHeader({ organization }: OrganizationHeaderProps) {
  return (
    <h1
      data-testid="organization-name"
      className="text-2xl font-semibold tracking-tight break-words"
    >
      {organization.name}
    </h1>
  );
}
