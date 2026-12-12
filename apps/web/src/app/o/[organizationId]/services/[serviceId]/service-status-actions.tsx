'use client';

import type { ServiceStatus } from '@agova/validation';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { notify } from '@/lib/notify';
import { apiErrorMessage, apiRequest } from '@/lib/api-client';

interface ServiceStatusActionsProps {
  organizationId: string;
  serviceId: string;
  serviceName: string;
  status: ServiceStatus;
}

/** Publish a draft or archived service; archive a draft or published one (ADR-0004). */
export function ServiceStatusActions({
  organizationId,
  serviceId,
  serviceName,
  status,
}: ServiceStatusActionsProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);

  async function change(action: 'publish' | 'archive') {
    setPending(true);
    setError(null);
    try {
      const res = await apiRequest(
        `/api/v1/organizations/${organizationId}/services/${serviceId}/${action}`,
        'POST',
      );
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      setConfirmArchive(false);
      router.refresh();
    } catch {
      notify.networkError();
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        {status !== 'PUBLISHED' && (
          <Button type="button" disabled={pending} onClick={() => void change('publish')}>
            {status === 'ARCHIVED' ? 'Publish again' : 'Publish'}
          </Button>
        )}
        {status !== 'ARCHIVED' && (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => setConfirmArchive(true)}
          >
            Archive
          </Button>
        )}
      </div>
      {error && !confirmArchive && <Notice tone="error">{error}</Notice>}
      <ConfirmDialog
        open={confirmArchive}
        onOpenChange={(open) => {
          setConfirmArchive(open);
          if (!open) setError(null);
        }}
        title={`Archive ${serviceName}?`}
        description="It can no longer be booked. Existing bookings stay. You can publish it again later."
        confirmLabel="Archive"
        pending={pending}
        onConfirm={() => void change('archive')}
        error={error}
      />
    </div>
  );
}
