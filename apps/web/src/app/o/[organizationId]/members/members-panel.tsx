'use client';

import type { Member, MemberResponse } from '@agova/validation';
import { MoreHorizontal } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Notice } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { API_NETWORK_ERROR, apiError, apiRequest } from '@/lib/api-client';
import { roleLabel } from '@/lib/organizations';
import { AddMemberDialog } from './add-member-dialog';
import { TransferOwnershipDialog } from './transfer-ownership-dialog';

interface MembersPanelProps {
  organizationId: string;
  organizationName: string;
  members: Member[];
  canAddMembers: boolean;
  canAddAdmins: boolean;
}

type Feedback = { tone: 'success' | 'error'; text: string } | null;

/** A refused action; `reauth` when the API asks for a recent sign-in (REAUTH_REQUIRED). */
type Problem = { message: string; reauth: boolean } | null;

async function problemOf(res: Response): Promise<NonNullable<Problem>> {
  const { code, message } = await apiError(res);
  return { message, reauth: code === 'REAUTH_REQUIRED' };
}

function addedMessage({ member, emailSent }: MemberResponse): string {
  if (member.status === 'invited') {
    return emailSent === false
      ? `${member.name} was added, but the invitation email could not be sent. Use “Resend invitation”.`
      : `${member.name} was added. We emailed them an invitation to set up their account.`;
  }
  return emailSent === false
    ? `${member.name} was added, but we could not email them.`
    : `${member.name} was added. We emailed them a link.`;
}

/**
 * The member list and its actions (ADR-0012). Which actions a row offers comes from the API
 * (`canChangeRole`, `canRemove`, `canResendInvitation`, `canTransferOwnership`); the API checks
 * again on every request.
 */
export function MembersPanel({
  organizationId,
  organizationName,
  members,
  canAddMembers,
  canAddAdmins,
}: MembersPanelProps) {
  const router = useRouter();
  const [feedback, setFeedback] = useState<Feedback>(null);
  // Removing or demoting an admin needs a recent sign-in (owner decision, 2026-12-08).
  const [problem, setProblem] = useState<Problem>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [removeError, setRemoveError] = useState<Problem>(null);
  const [transferring, setTransferring] = useState<Member | null>(null);
  const base = `/api/v1/organizations/${organizationId}/members` as const;

  async function run(member: Member, action: () => Promise<Response>, success: string) {
    setBusy(member.membershipId);
    setFeedback(null);
    setProblem(null);
    try {
      const res = await action();
      if (!res.ok) {
        setProblem(await problemOf(res));
        return;
      }
      if (res.status !== 204) {
        const body = (await res.json()) as { emailSent?: boolean };
        if (body.emailSent === false) {
          setFeedback({
            tone: 'error',
            text: 'The invitation email could not be sent. Try again later.',
          });
          return;
        }
      }
      setFeedback({ tone: 'success', text: success });
      router.refresh();
    } catch {
      setProblem({ message: API_NETWORK_ERROR, reauth: false });
    } finally {
      setBusy(null);
    }
  }

  async function signInAgain() {
    setSigningOut(true);
    try {
      const res = await fetch('/api/auth/sign-out', { method: 'POST' });
      if (!res.ok) {
        setProblem({ message: 'Sign-out failed. Please try again.', reauth: false });
        return;
      }
      router.push('/sign-in?reauth=1');
      router.refresh();
    } catch {
      setProblem({ message: API_NETWORK_ERROR, reauth: false });
    } finally {
      setSigningOut(false);
    }
  }

  function problemNotice(shown: Problem) {
    if (!shown) return null;
    if (!shown.reauth) return <Notice tone="error">{shown.message}</Notice>;
    return (
      <Notice tone="info">
        <span className="grid justify-items-start gap-3">
          <span>{shown.message}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void signInAgain()}
            disabled={signingOut}
          >
            Sign out and sign in again
          </Button>
        </span>
      </Notice>
    );
  }

  async function confirmRemove() {
    if (!removing) return;
    const member = removing;
    setBusy(member.membershipId);
    setRemoveError(null);
    try {
      const res = await apiRequest(`${base}/${member.membershipId}`, 'DELETE');
      if (!res.ok) {
        setRemoveError(await problemOf(res));
        return;
      }
      setRemoving(null);
      if (member.isYou) {
        router.push('/account');
      } else {
        setFeedback({ tone: 'success', text: `${member.name} was removed.` });
      }
      router.refresh();
    } catch {
      setRemoveError({ message: API_NETWORK_ERROR, reauth: false });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1.5">
          <CardTitle>
            <h2>Members</h2>
          </CardTitle>
          <CardDescription>
            {members.length === 1 ? '1 person' : `${members.length} people`} in {organizationName}.
          </CardDescription>
        </div>
        {canAddMembers && (
          <AddMemberDialog
            organizationId={organizationId}
            canAddAdmins={canAddAdmins}
            onAdded={(result) => {
              setFeedback({ tone: 'success', text: addedMessage(result) });
              router.refresh();
            }}
          />
        )}
      </CardHeader>
      <CardContent className="grid gap-4">
        {feedback && <Notice tone={feedback.tone}>{feedback.text}</Notice>}
        {problemNotice(problem)}
        <ul data-testid="member-list" className="grid divide-y">
          {members.map((member) => {
            const otherRole = member.role === 'ADMIN' ? 'STAFF' : 'ADMIN';
            const hasActions =
              member.canChangeRole ||
              member.canResendInvitation ||
              member.canTransferOwnership ||
              member.canRemove;
            return (
              <li
                key={member.membershipId}
                data-testid="member-row"
                className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0"
              >
                <div className="grid min-w-0 flex-1 basis-48 gap-0.5">
                  <span className="truncate text-sm font-medium">
                    {member.name}
                    {member.isYou && <span className="text-muted-foreground"> (you)</span>}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">{member.email}</span>
                </div>
                <div className="flex items-center gap-2">
                  {member.status === 'invited' && (
                    <Badge variant="warning">Invitation pending</Badge>
                  )}
                  <Badge variant={member.role === 'OWNER' ? 'info' : 'outline'}>
                    {roleLabel(member.role)}
                  </Badge>
                  {hasActions ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={busy === member.membershipId}
                          aria-label={`Actions for ${member.name}`}
                        >
                          <MoreHorizontal aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {member.canChangeRole && (
                          <DropdownMenuItem
                            onSelect={() =>
                              void run(
                                member,
                                () =>
                                  apiRequest(`${base}/${member.membershipId}`, 'PATCH', {
                                    role: otherRole,
                                  }),
                                `${member.name} is now ${otherRole === 'ADMIN' ? 'an admin' : 'staff'}.`,
                              )
                            }
                          >
                            {otherRole === 'ADMIN' ? 'Make admin' : 'Make staff'}
                          </DropdownMenuItem>
                        )}
                        {member.canResendInvitation && (
                          <DropdownMenuItem
                            onSelect={() =>
                              void run(
                                member,
                                () =>
                                  apiRequest(
                                    `${base}/${member.membershipId}/resend-invitation`,
                                    'POST',
                                  ),
                                `We sent ${member.name} a new invitation.`,
                              )
                            }
                          >
                            Resend invitation
                          </DropdownMenuItem>
                        )}
                        {member.canTransferOwnership && (
                          <DropdownMenuItem
                            onSelect={() => {
                              setFeedback(null);
                              setProblem(null);
                              setTransferring(member);
                            }}
                          >
                            Make owner
                          </DropdownMenuItem>
                        )}
                        {member.canRemove && (
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => {
                              setRemoveError(null);
                              setProblem(null);
                              setRemoving(member);
                            }}
                          >
                            {member.isYou ? 'Leave organization' : 'Remove'}
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : (
                    // Keeps rows aligned when a member has no actions.
                    <span className="inline-block size-9" aria-hidden="true" />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
      <TransferOwnershipDialog
        organizationId={organizationId}
        organizationName={organizationName}
        member={transferring}
        onOpenChange={(open) => !open && setTransferring(null)}
        onTransferred={(member, emailSent) => {
          setTransferring(null);
          setFeedback({
            tone: 'success',
            text: emailSent
              ? `${member.name} is now the owner. You are now an admin.`
              : `${member.name} is now the owner and you are now an admin, but we could not email you both about it.`,
          });
          router.refresh();
        }}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={
          removing?.isYou ? `Leave ${organizationName}?` : `Remove ${removing?.name ?? 'member'}?`
        }
        description={
          removing?.isYou
            ? 'You lose access right away. An owner or admin can add you again.'
            : removing?.role === 'ADMIN'
              ? 'They lose access to this organization right away and we email them about it. Their AGOVA account stays. You must have signed in within the last 15 minutes.'
              : 'They lose access to this organization right away. Their AGOVA account stays.'
        }
        confirmLabel={removing?.isYou ? 'Leave' : 'Remove'}
        pending={busy !== null && busy === removing?.membershipId}
        onConfirm={() => void confirmRemove()}
        error={problemNotice(removeError)}
      />
    </Card>
  );
}
