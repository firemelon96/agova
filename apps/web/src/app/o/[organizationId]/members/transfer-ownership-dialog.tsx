'use client';

import {
  transferOwnershipResponseSchema,
  type Member,
  type TransferOwnershipRequest,
} from '@agova/validation';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { notify } from '@/lib/notify';
import { API_NETWORK_ERROR, apiError, apiRequest } from '@/lib/api-client';
import { confirmsOrganizationName } from '@/lib/organizations';

interface TransferOwnershipDialogProps {
  organizationId: string;
  organizationName: string;
  /** The member who would become the owner; null when the dialog is closed. */
  member: Member | null;
  onOpenChange: (open: boolean) => void;
  onTransferred: (member: Member, emailSent: boolean) => void;
}

type Problem = { kind: 'error'; message: string } | { kind: 'reauth'; message: string } | null;

/**
 * Makes another member the owner (ADR-0012 step 3). The owner types the organization's name to
 * confirm. The API decides everything else, including asking for a recent sign-in: when it
 * answers REAUTH_REQUIRED, the dialog offers to sign out so the owner can sign in again.
 */
export function TransferOwnershipDialog({
  organizationId,
  organizationName,
  member,
  onOpenChange,
  onTransferred,
}: TransferOwnershipDialogProps) {
  const router = useRouter();
  const inputId = useId();
  const [typed, setTyped] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const confirmed = confirmsOrganizationName(typed, organizationName);

  function close(open: boolean) {
    if (pending || open) return;
    setTyped('');
    setProblem(null);
    onOpenChange(false);
  }

  async function transfer() {
    if (!member || !confirmed) return;
    setPending(true);
    setProblem(null);
    try {
      const body: TransferOwnershipRequest = { membershipId: member.membershipId };
      const res = await apiRequest(
        `/api/v1/organizations/${organizationId}/ownership`,
        'POST',
        body,
      );
      if (!res.ok) {
        const { code, message } = await apiError(res);
        setProblem({ kind: code === 'REAUTH_REQUIRED' ? 'reauth' : 'error', message });
        return;
      }
      const parsed = transferOwnershipResponseSchema.safeParse(await res.json());
      setTyped('');
      onTransferred(member, parsed.success ? parsed.data.emailSent : false);
    } catch {
      notify.networkError();
    } finally {
      setPending(false);
    }
  }

  async function signInAgain() {
    setPending(true);
    try {
      const res = await fetch('/api/auth/sign-out', { method: 'POST' });
      if (!res.ok) {
        setProblem({ kind: 'reauth', message: 'Sign-out failed. Please try again.' });
        return;
      }
      router.push('/sign-in?reauth=1');
      router.refresh();
    } catch {
      setProblem({ kind: 'reauth', message: API_NETWORK_ERROR });
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={member !== null} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Make {member?.name ?? 'this member'} the owner?</DialogTitle>
          <DialogDescription>
            They take over billing, admins and the organization itself. You become an admin and
            cannot undo this yourself: only the new owner can give ownership back. If PayMongo is
            connected, online deposits keep going to the account connected now until the new owner
            connects their own on the Payments page.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void transfer();
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor={inputId}>
              Type <span className="font-semibold">{organizationName}</span> to confirm
            </Label>
            <Input
              id={inputId}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              disabled={pending}
            />
          </div>
          {problem?.kind === 'error' && <Notice tone="error">{problem.message}</Notice>}
          {problem?.kind === 'reauth' && (
            <Notice tone="info">
              <span className="grid justify-items-start gap-3">
                <span>{problem.message}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void signInAgain()}
                  disabled={pending}
                >
                  Sign out and sign in again
                </Button>
              </span>
            </Notice>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={pending || !confirmed}>
              {pending ? 'Please wait…' : 'Make owner'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
