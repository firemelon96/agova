'use client';

import type { OrganizationPlan } from '@agova/validation';
import { Star } from 'lucide-react';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { useServiceStatusChange } from './service-status-actions';

/**
 * Shows a published trip first on the business's page, or stops (ADR-0017 decision 9). There is
 * one such place, so taking it from another trip asks first. The API checks the role again.
 */
export function FeatureTripAction({
  organizationId,
  serviceId,
  serviceName,
  featured,
  replaces,
  plan,
}: {
  organizationId: string;
  serviceId: string;
  serviceName: string;
  featured: boolean;
  /** The name of the trip featured now, when it is another one. */
  replaces: string | null;
  plan: OrganizationPlan;
}) {
  const { pending, error, setError, change } = useServiceStatusChange({
    organizationId,
    serviceId,
    serviceName,
  });
  const [asking, setAsking] = useState(false);
  const place = plan === 'WEBSITE' ? 'at the top of your website' : 'first on your booking page';

  async function feature() {
    if (await change('feature')) setAsking(false);
  }

  return (
    <div className="grid gap-3">
      <div>
        {featured ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => void change('unfeature')}
          >
            Stop featuring
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            title={`Show it ${place}`}
            onClick={() => (replaces === null ? void feature() : setAsking(true))}
          >
            <Star aria-hidden="true" />
            Feature this trip
          </Button>
        )}
      </div>
      {error && !asking && <Notice tone="error">{error}</Notice>}
      <ConfirmDialog
        open={asking}
        onOpenChange={(open) => {
          setAsking(open);
          if (!open) setError(null);
        }}
        title={`Feature ${serviceName}?`}
        description={`${replaces} is shown ${place} now. This trip takes its place. You can change it back at any time.`}
        confirmLabel="Feature this trip"
        destructive={false}
        pending={pending}
        onConfirm={() => void feature()}
        error={error}
      />
    </div>
  );
}
