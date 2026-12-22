'use client';

import type { ServiceKind, ServiceStatus } from '@agova/validation';
import { Archive, Code, ExternalLink, MoreHorizontal, Pencil, Send } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { notify } from '@/lib/notify';
import { publicBase } from '@/lib/public-paths';
import { BookButtonDialog } from './[serviceId]/book-button-snippet';
import { ArchiveServiceDialog, useServiceStatusChange } from './[serviceId]/service-status-actions';

interface ServiceRowActionsProps {
  organizationId: string;
  service: { id: string; name: string; status: ServiceStatus; kind: ServiceKind };
  /** The business's public address; null before the Kumpas team sets one. */
  slug: string | null;
  /** Owners and admins (`services:manage`) publish and archive; everyone else edits nothing. */
  canManage: boolean;
}

/**
 * A service's actions in the Services table (owner request, 2026-12-18): open it, share its Book
 * button and link while it is published, and publish or archive it. The API checks each change.
 */
export function ServiceRowActions({
  organizationId,
  service,
  slug,
  canManage,
}: ServiceRowActionsProps) {
  const [sharing, setSharing] = useState(false);
  const status = useServiceStatusChange({
    organizationId,
    serviceId: service.id,
    serviceName: service.name,
  });
  const published = service.status === 'PUBLISHED';
  // Guests book rentals online in a later slice (ADR-0021 decision 4): no page or button yet.
  const shareable = published && service.kind !== 'RENTAL';
  const href = `/o/${organizationId}/services/${service.id}`;

  // A refused publish shows as a toast; a refused archive stays in its dialog.
  const { error, confirmArchive, setError } = status;
  useEffect(() => {
    if (error && !confirmArchive) {
      notify.error(error);
      setError(null);
    }
  }, [error, confirmArchive, setError]);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={status.pending}
            aria-label={`Actions for ${service.name}`}
            data-testid="service-actions"
          >
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          <DropdownMenuItem asChild>
            <Link href={href}>
              <Pencil aria-hidden="true" />
              {canManage ? 'Edit' : 'View'}
            </Link>
          </DropdownMenuItem>
          {shareable && (
            <>
              <DropdownMenuItem onSelect={() => setSharing(true)}>
                <Code aria-hidden="true" />
                Book button and link
              </DropdownMenuItem>
              {slug && (
                <DropdownMenuItem asChild>
                  <a
                    href={`${publicBase(slug, 'page')}/services/${service.id}`}
                    target="_blank"
                    rel="noopener"
                  >
                    <ExternalLink aria-hidden="true" />
                    Open booking page
                  </a>
                </DropdownMenuItem>
              )}
            </>
          )}
          {canManage && (
            <>
              <DropdownMenuSeparator />
              {!published && (
                <DropdownMenuItem onSelect={() => void status.change('publish')}>
                  <Send aria-hidden="true" />
                  {service.status === 'ARCHIVED' ? 'Publish again' : 'Publish'}
                </DropdownMenuItem>
              )}
              {service.status !== 'ARCHIVED' && (
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => status.setConfirmArchive(true)}
                >
                  <Archive aria-hidden="true" />
                  Archive
                </DropdownMenuItem>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {shareable && (
        <BookButtonDialog
          slug={slug}
          serviceId={service.id}
          serviceName={service.name}
          open={sharing}
          onOpenChange={setSharing}
        />
      )}
      {canManage && <ArchiveServiceDialog serviceName={service.name} status={status} />}
    </>
  );
}
