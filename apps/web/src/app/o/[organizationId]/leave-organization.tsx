'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { notify } from '@/lib/notify';
import { apiErrorMessage, apiRequest } from '@/lib/api-client';

interface LeaveOrganizationProps {
  organizationId: string;
  organizationName: string;
  membershipId: string;
}

/** Lets an admin or staff member leave (ADR-0012). The owner must transfer ownership first. */
export function LeaveOrganization({
  organizationId,
  organizationName,
  membershipId,
}: LeaveOrganizationProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function leave() {
    setPending(true);
    setError(null);
    try {
      const res = await apiRequest(
        `/api/v1/organizations/${organizationId}/members/${membershipId}`,
        'DELETE',
      );
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      router.push('/start');
      router.refresh();
    } catch {
      notify.networkError();
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <div>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setError(null);
            setOpen(true);
          }}
        >
          Leave organization
        </Button>
      </div>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Leave ${organizationName}?`}
        description="You lose access right away. An owner or admin can add you again."
        confirmLabel="Leave"
        pending={pending}
        onConfirm={() => void leave()}
        error={error && <Notice tone="error">{error}</Notice>}
      />
    </>
  );
}
