'use client';

import type { RentalOutage } from '@agova/validation';
import { Wrench } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { apiErrorMessage, apiRequest } from '@/lib/api-client';
import { notify } from '@/lib/notify';
import { itemsLabel, itemsOutNow, outagePeriodLabel } from '@/lib/rental-outages';
import { TakeOutOfUseDialog } from './take-out-of-use-dialog';

interface OutOfUseCardProps {
  organizationId: string;
  serviceId: string;
  serviceName: string;
  itemCount: number;
  /** An archived rental's items can be put back, but no more taken out. */
  archived: boolean;
  timezone: string;
  /** Out now or planned, soonest first; null when they could not be loaded. */
  outages: RentalOutage[] | null;
}

/**
 * A rental's items out of use, for everyone on the team (ADR-0021 decisions 13 and 19; board
 * OutOfUseRental). "Back in use" works at once and returns the whole entry (decision 18).
 */
export function OutOfUseCard({
  organizationId,
  serviceId,
  serviceName,
  itemCount,
  archived,
  timezone,
  outages,
}: OutOfUseCardProps) {
  const router = useRouter();
  const [ending, setEnding] = useState<string | null>(null);
  const path =
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/services/${encodeURIComponent(serviceId)}/outages` as const;

  async function end(outage: RentalOutage) {
    setEnding(outage.id);
    try {
      const res = await apiRequest(`${path}/${outage.id}`, 'DELETE');
      if (res.ok) {
        notify.success(
          outage.state === 'PLANNED'
            ? 'Planned time out of use removed.'
            : `${itemsLabel(outage.count)} back in use.`,
        );
      } else {
        notify.error(await apiErrorMessage(res));
      }
      // Also after a refusal: someone else may have put them back already.
      router.refresh();
    } catch {
      notify.networkError();
    } finally {
      setEnding(null);
    }
  }

  const out = itemsOutNow(outages ?? []);
  const groups = [
    { title: 'Now', action: 'Back in use', rows: outages?.filter((o) => o.state === 'NOW') ?? [] },
    {
      title: 'Planned',
      action: 'Remove',
      rows: outages?.filter((o) => o.state === 'PLANNED') ?? [],
    },
  ].filter((g) => g.rows.length > 0);

  return (
    <section
      aria-labelledby="out-of-use"
      className="grid min-w-0 gap-4 rounded-xl border bg-card p-4 text-card-foreground sm:p-6"
      data-testid="out-of-use"
    >
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
        <div className="grid gap-1">
          <h2 id="out-of-use" className="text-base font-semibold">
            Out of use
          </h2>
          <p className="text-sm text-muted-foreground">
            For repairs or anything else. Nobody can book these items until they are back.
          </p>
        </div>
        {!archived && outages && (
          <TakeOutOfUseDialog
            path={path}
            bookingsHref={`/o/${organizationId}/bookings`}
            serviceName={serviceName}
            itemCount={itemCount}
            timezone={timezone}
            outages={outages}
          />
        )}
      </div>
      {outages === null ? (
        <Notice tone="error">
          We could not load the items out of use right now. Please try again shortly.
        </Notice>
      ) : (
        <>
          <p
            className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2.5 text-sm"
            data-testid="out-of-use-now"
          >
            <Wrench className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {out === 0 ? (
              <span>None out of use now.</span>
            ) : (
              <span>
                <strong className="font-semibold">
                  {out} of {itemCount}
                </strong>{' '}
                out of use now. {out >= itemCount ? 'None' : itemCount - out} can be rented.
              </span>
            )}
          </p>
          {groups.map((group) => (
            <div key={group.title} className="grid gap-2">
              <h3 className="text-xs font-medium text-muted-foreground">{group.title}</h3>
              <ul className="divide-y border-t">
                {group.rows.map((o) => (
                  <li key={o.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="grid min-w-0 gap-0.5 text-sm">
                      <span className="font-medium">{itemsLabel(o.count)}</span>
                      <span className="text-muted-foreground">{outagePeriodLabel(o)}</span>
                      {o.note && (
                        <span className="text-xs break-words text-muted-foreground">{o.note}</span>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="max-sm:h-11"
                      disabled={ending !== null}
                      aria-label={`${group.action}: ${itemsLabel(o.count)}, ${outagePeriodLabel(o)}`}
                      onClick={() => void end(o)}
                    >
                      {ending === o.id ? 'Please wait…' : group.action}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
