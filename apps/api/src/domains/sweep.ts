import type { Logger } from 'pino';
import { DomainError } from '../http';
import { checkDomain, type DomainDeps } from './service';

// Checks businesses' domains by itself (ADR-0017 decision 8), inside the API like the hold sweep
// (ADR-0005): those waiting for their records, for their certificate or switched off every hour,
// live ones every day.

/** How often the sweep looks for domains that are due. */
export const DOMAIN_SWEEP_INTERVAL_MS = 10 * 60 * 1000;
export const WAITING_CHECK_MS = 60 * 60 * 1000;
export const LIVE_CHECK_MS = 24 * 60 * 60 * 1000;
/** Domains one sweep checks at most, one at a time; the rest are due at the next. */
const MAX_PER_SWEEP = 200;

export interface DomainSweepDeps extends Omit<DomainDeps, 'targetIp'> {
  targetIp: string;
  log: Pick<Logger, 'info' | 'error'>;
  /** For tests. */
  now?: () => Date;
  /** For tests: only these organizations' domains (others may be in the same database). */
  organizationIds?: string[];
  shouldStop?: () => boolean;
}

/**
 * One sweep. Off the Website plan nothing is checked, as for "Check now". A domain that fails to
 * be checked is logged, and the others go on.
 */
export async function sweepDomains(
  deps: DomainSweepDeps,
): Promise<{ checked: number; changed: number; failed: number }> {
  const at = (deps.now?.() ?? new Date()).getTime();
  const due = await deps.db.organizationDomain.findMany({
    where: {
      organization: { plan: 'WEBSITE' },
      ...(deps.organizationIds ? { organizationId: { in: deps.organizationIds } } : {}),
      OR: [
        { lastCheckedAt: null },
        { status: { not: 'LIVE' }, lastCheckedAt: { lte: new Date(at - WAITING_CHECK_MS) } },
        { status: 'LIVE', lastCheckedAt: { lte: new Date(at - LIVE_CHECK_MS) } },
      ],
    },
    orderBy: { lastCheckedAt: { sort: 'asc', nulls: 'first' } },
    take: MAX_PER_SWEEP,
  });
  const report = { checked: 0, changed: 0, failed: 0 };
  for (const row of due) {
    if (deps.shouldStop?.()) break;
    try {
      report.checked += 1;
      for (const outcome of await checkDomain(deps, deps.targetIp, row)) {
        if (outcome.from === outcome.to) continue;
        report.changed += 1;
        deps.log.info({ event: 'domain.status_changed', ...outcome }, 'Domain status changed');
      }
    } catch (err) {
      // Another business holds it: the check was saved, and the page says so on "Check now".
      if (err instanceof DomainError) continue;
      report.failed += 1;
      // Its next turn comes as for any other, so one that always fails can't crowd the rest out.
      await deps.db.organizationDomain
        .updateMany({ where: { id: row.id }, data: { lastCheckedAt: new Date(at) } })
        .catch(() => undefined);
      deps.log.error(
        {
          event: 'domain.check_failed',
          organizationId: row.organizationId,
          errorName: err instanceof Error ? err.name : typeof err,
        },
        'Domain check failed',
      );
    }
  }
  return report;
}

/** Runs sweepDomains every `intervalMs`, never two at once; stop() waits for the current check. */
export function startDomainSweeper(
  deps: DomainSweepDeps,
  intervalMs = DOMAIN_SWEEP_INTERVAL_MS,
): { stop: () => Promise<void> } {
  let running: Promise<void> | null = null;
  let stopped = false;
  const tick = () => {
    if (running || stopped) return;
    running = sweepDomains({ ...deps, shouldStop: () => stopped })
      .then((report) => {
        if (report.checked > 0) {
          deps.log.info({ event: 'domain.sweep', ...report }, 'Domains checked');
        }
      })
      .catch((err: unknown) =>
        deps.log.error(
          { event: 'domain.sweep_failed', errorName: err instanceof Error ? err.name : typeof err },
          'Domain sweep failed',
        ),
      )
      .finally(() => {
        running = null;
      });
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      await running;
    },
  };
}
