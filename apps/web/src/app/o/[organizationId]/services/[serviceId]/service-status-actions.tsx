'use client';

import type { ServiceStatus } from '@agova/validation';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { notify } from '@/lib/notify';
import { apiErrorMessage, apiRequest } from '@/lib/api-client';

interface ServiceStatusProps {
  organizationId: string;
  serviceId: string;
  serviceName: string;
}

/**
 * Publishing, archiving and featuring a service (ADR-0004, ADR-0017), shared by the service page's header and the
 * Services table's row menu. The API checks the role and the change again.
 */
export function useServiceStatusChange({ organizationId, serviceId }: ServiceStatusProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);

  async function change(action: 'publish' | 'archive' | 'feature' | 'unfeature'): Promise<boolean> {
    setPending(true);
    setError(null);
    try {
      const res = await apiRequest(
        `/api/v1/organizations/${organizationId}/services/${serviceId}/${action}`,
        'POST',
      );
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return false;
      }
      setConfirmArchive(false);
      router.refresh();
      return true;
    } catch {
      notify.networkError();
      return false;
    } finally {
      setPending(false);
    }
  }

  return { pending, error, setError, confirmArchive, setConfirmArchive, change };
}

/** The archive confirmation, for either place. */
export function ArchiveServiceDialog({
  serviceName,
  status,
}: {
  serviceName: string;
  status: ReturnType<typeof useServiceStatusChange>;
}) {
  return (
    <ConfirmDialog
      open={status.confirmArchive}
      onOpenChange={(open) => {
        status.setConfirmArchive(open);
        if (!open) status.setError(null);
      }}
      title={`Archive ${serviceName}?`}
      description="It can no longer be booked. Existing bookings stay. You can publish it again later."
      confirmLabel="Archive"
      pending={status.pending}
      onConfirm={() => void status.change('archive')}
      error={status.error}
    />
  );
}

/** Publish a draft or archived service; archive a draft or published one (ADR-0004). */
export function ServiceStatusActions({
  status: serviceStatus,
  ...props
}: ServiceStatusProps & { status: ServiceStatus }) {
  const status = useServiceStatusChange(props);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        {serviceStatus !== 'ARCHIVED' && (
          <Button
            type="button"
            variant="outline"
            disabled={status.pending}
            onClick={() => status.setConfirmArchive(true)}
          >
            Archive
          </Button>
        )}
        {serviceStatus !== 'PUBLISHED' && (
          <Button
            type="button"
            disabled={status.pending}
            onClick={() => void status.change('publish')}
          >
            {serviceStatus === 'ARCHIVED' ? 'Publish again' : 'Publish'}
          </Button>
        )}
      </div>
      {status.error && !status.confirmArchive && <Notice tone="error">{status.error}</Notice>}
      <ArchiveServiceDialog serviceName={props.serviceName} status={status} />
    </div>
  );
}
