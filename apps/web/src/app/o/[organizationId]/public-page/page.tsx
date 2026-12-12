import { organizationIdSchema } from '@agova/validation';
import { notFound, redirect } from 'next/navigation';

interface Props {
  params: Promise<{ organizationId: string }>;
}

/**
 * The "Public page" settings moved into the Website page as its "Business details" tab; this
 * address stays so links and bookmarks keep working.
 */
export default async function PublicPageRedirect({ params }: Props) {
  const { organizationId } = await params;
  if (!organizationIdSchema.safeParse(organizationId).success) notFound();
  redirect(`/o/${organizationId}/website?tab=details`);
}
