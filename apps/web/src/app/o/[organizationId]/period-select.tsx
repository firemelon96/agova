'use client';

import type { ReportPeriod } from '@agova/validation';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { PERIOD_LABELS } from '@/lib/reports';

const PERIODS: ReportPeriod[] = ['7d', '30d', '90d'];

/**
 * A reporting period (Current app board, Main): the presets only (ADR-0016), in the shadcn
 * Select; choosing one reloads `basePath` with `?period=`. Used by the Overview and the Kumpas
 * dashboard (ADR-0019).
 */
export function PeriodSelect({ basePath, period }: { basePath: string; period: ReportPeriod }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Select
      value={period}
      disabled={pending}
      onValueChange={(next) =>
        startTransition(() => router.push(`${basePath}?period=${next}`, { scroll: false }))
      }
    >
      <SelectTrigger
        aria-label="Reporting period"
        className="h-10 w-40 bg-card font-medium data-[size=default]:h-10"
        data-testid="period-select"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        {PERIODS.map((p) => (
          <SelectItem key={p} value={p}>
            {PERIOD_LABELS[p]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
