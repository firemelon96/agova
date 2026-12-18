'use client';

import {
  connectGatewayRequestSchema,
  gatewayResponseSchema,
  type ConnectGatewayRequest,
  type ConnectedGateway,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';
import { useForm } from 'react-hook-form';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { API_NETWORK_ERROR, apiError, apiRequest } from '@/lib/api-client';
import { notify } from '@/lib/notify';
import { formatInstant } from '@/lib/bookings';
import { gatewayOwnerNotice } from '@/lib/payments';

interface PaymentsSettingsProps {
  organizationId: string;
  timezone: string;
  gateway: ConnectedGateway | null;
  /** False on a production server: live keys only (ADR-0005). */
  testKeysAllowed: boolean;
  /** False after an ownership transfer: the account is the previous owner's. */
  connectedByYou: boolean;
}

type Problem = { kind: 'error' | 'reauth'; message: string };

/** Nothing to subscribe to: true in the browser, false while rendering on the server. */
const noSubscription = () => () => undefined;

const UNREACHABLE =
  'PayMongo could not be reached. Nothing was changed; please try again in a few minutes.';

/** The failure of a gateway call, in words; 503 means PayMongo itself did not answer. */
async function problemOf(res: Response): Promise<Problem> {
  if (res.status === 503) return { kind: 'error', message: UNREACHABLE };
  const { code, message } = await apiError(res);
  return { kind: code === 'REAUTH_REQUIRED' ? 'reauth' : 'error', message };
}

/**
 * The owner's PayMongo account (ADR-0005 part 7). Keys go to the API once and never come back:
 * the page shows the public key and the secret key's last 4 characters. The API checks the keys
 * with PayMongo, asks for a recent sign-in and registers the webhook.
 */
export function PaymentsSettings({
  organizationId,
  timezone,
  gateway: loaded,
  testKeysAllowed,
  connectedByYou,
}: PaymentsSettingsProps) {
  const router = useRouter();
  // Hidden at once on disconnect, before the refreshed page arrives.
  const [removed, setRemoved] = useState(false);
  const gateway = removed ? null : loaded;
  const [editing, setEditing] = useState(gateway === null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  // Until React runs, a submit would post the keys to the page itself: keep the button off.
  const ready = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  const path =
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/payment-gateway` as const;

  const form = useForm<ConnectGatewayRequest>({
    resolver: zodResolver(connectGatewayRequestSchema),
    defaultValues: { publicKey: '', secretKey: '' },
  });

  async function connect(values: ConnectGatewayRequest) {
    setProblem(null);
    try {
      const res = await apiRequest(path, 'PUT', values);
      if (!res.ok) {
        setProblem(await problemOf(res));
        return;
      }
      const parsed = gatewayResponseSchema.safeParse(await res.json());
      form.reset({ publicKey: '', secretKey: '' });
      setRemoved(false);
      setEditing(false);
      if (parsed.success && parsed.data.gateway?.mode === 'TEST') {
        notify.warning(
          'PayMongo connected in test mode: no real money moves. Connect live keys when you are ready.',
        );
      } else {
        notify.success('PayMongo connected. Guests can now pay deposits online.');
      }
      router.refresh();
    } catch {
      notify.networkError();
    }
  }

  async function disconnect() {
    setPending(true);
    setProblem(null);
    try {
      const res = await apiRequest(path, 'DELETE');
      if (!res.ok) {
        setProblem(await problemOf(res));
        return;
      }
      setConfirming(false);
      setRemoved(true);
      setEditing(true);
      notify.warning(
        'PayMongo disconnected. Services with a deposit can no longer be booked online.',
      );
      router.refresh();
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

  const submitting = form.formState.isSubmitting;
  const ownerNotice = gatewayOwnerNotice({ gateway, connectedByYou });
  const problemNotice = problem && (
    <Notice tone="error">
      <span className="grid gap-2">
        <span>{problem.message}</span>
        {problem.kind === 'reauth' && (
          <span>
            <Button type="button" size="sm" disabled={pending} onClick={() => void signInAgain()}>
              Sign out and sign in again
            </Button>
          </span>
        )}
      </span>
    </Notice>
  );

  return (
    <div className="grid gap-6">
      {ownerNotice && <Notice tone="info">{ownerNotice}</Notice>}

      <section
        aria-labelledby="paymongo-heading"
        className="grid max-w-[640px] gap-4 rounded-xl border bg-card p-6"
        data-testid={gateway ? 'gateway-connected' : 'gateway-not-connected'}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="paymongo-heading" className="font-semibold">
            PayMongo
          </h2>
          <div className="flex flex-wrap gap-2">
            {gateway ? (
              <>
                <Badge variant={gateway.mode === 'LIVE' ? 'success' : 'warning'}>
                  {gateway.mode === 'LIVE' ? 'Live' : 'Test mode'}
                </Badge>
                <Badge variant="success">Connected</Badge>
              </>
            ) : (
              <Badge variant="outline">Not connected</Badge>
            )}
          </div>
        </div>

        <Notice tone="info">
          A booking counts as paid only when PayMongo tells us, not when the guest returns from the
          payment page.
        </Notice>

        {gateway?.mode === 'TEST' && (
          <p className="text-sm text-warning-text">
            {testKeysAllowed
              ? 'Test mode: guests can go through checkout, but no real money is taken. Do not share your booking page with real guests until you connect live keys.'
              : 'Test mode is not accepted on this server: guests cannot pay deposits online until you replace these with live keys.'}
          </p>
        )}

        {gateway && (
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Public key</dt>
              <dd className="font-mono break-all">{gateway.publicKey}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Secret key</dt>
              <dd className="font-mono">•••• {gateway.secretKeyLast4}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">Connected</dt>
              <dd>
                {formatInstant(gateway.connectedAt, timezone)}
                {gateway.connectedBy ? ` by ${gateway.connectedBy.name}` : ''}
              </dd>
            </div>
          </dl>
        )}

        {gateway && !editing && (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => (setProblem(null), setEditing(true))}
            >
              Replace keys
            </Button>
            <Button
              type="button"
              variant="outline"
              className="border-destructive/30 text-destructive hover:bg-destructive/5 hover:text-destructive"
              onClick={() => (setProblem(null), setConfirming(true))}
            >
              Disconnect
            </Button>
          </div>
        )}

        {editing && (
          <form
            method="post"
            noValidate
            onSubmit={(e) => void form.handleSubmit(connect)(e)}
            aria-busy={submitting}
            aria-labelledby="connect-heading"
            className={gateway ? 'grid gap-4 border-t pt-4' : 'grid gap-4'}
          >
            <div className="grid gap-1">
              <h3 id="connect-heading" className="font-semibold">
                {gateway ? 'Replace your PayMongo keys' : 'Connect your PayMongo account'}
              </h3>
              <p className="text-sm text-muted-foreground">
                In your PayMongo dashboard, open Developers, then API keys, and copy both keys.{' '}
                {testKeysAllowed
                  ? 'Start with test keys (pk_test_ and sk_test_) to try a booking without real money.'
                  : 'Use your live keys (pk_live_ and sk_live_): test keys are not accepted here.'}
              </p>
            </div>
            <FormField
              control={form.control}
              name="publicKey"
              label="Public key"
              autoComplete="off"
              spellCheck={false}
              required
            />
            <FormField
              control={form.control}
              name="secretKey"
              label="Secret key"
              type="password"
              autoComplete="new-password"
              data-1p-ignore
              data-lpignore="true"
              spellCheck={false}
              required
              hint="Stored encrypted and never shown again. Only you, the owner, can change it."
            />
            {!confirming && problemNotice}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={submitting || !ready}>
                {submitting ? 'Checking with PayMongo…' : 'Connect PayMongo'}
              </Button>
              {gateway && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={submitting}
                  onClick={() => {
                    form.reset({ publicKey: '', secretKey: '' });
                    setProblem(null);
                    setEditing(false);
                  }}
                >
                  Cancel
                </Button>
              )}
            </div>
          </form>
        )}

        {!editing && !confirming && problemNotice}
      </section>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Disconnect PayMongo?"
        description="Your keys are deleted from Kumpas and PayMongo stops notifying it. Services with a deposit can no longer be booked online until you connect again. Bookings already paid stay paid. You must have signed in within the last 15 minutes."
        confirmLabel="Disconnect"
        pending={pending}
        onConfirm={() => void disconnect()}
        error={confirming ? problemNotice : undefined}
      />
    </div>
  );
}
