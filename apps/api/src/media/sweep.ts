import type { PrismaClient } from '@agova/db';
import { sweepUnusedImages } from './photos';
import type { ImageStorage } from './storage';
import { sweepUnusedVideos } from './videos';

/** How often the sweep runs: hourly is plenty for a day's grace. */
export const IMAGE_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

/** Both sweeps in turn: images, then highlight videos. */
async function sweepUnusedMedia(db: PrismaClient, storage: ImageStorage) {
  const images = await sweepUnusedImages(db, storage);
  const videos = await sweepUnusedVideos(db, storage);
  return { deleted: images.deleted + videos.deleted, failed: images.failed + videos.failed };
}

/**
 * Runs sweepUnusedMedia every `intervalMs`, never two at once in this process, as the hold sweep
 * does (ADR-0005); safe with several instances, since deleting twice is harmless.
 */
export function startImageSweeper(
  deps: {
    db: PrismaClient;
    storage: ImageStorage;
    log: {
      info: (fields: object, message: string) => void;
      error: (fields: object, message: string) => void;
    };
  },
  intervalMs = IMAGE_SWEEP_INTERVAL_MS,
): { stop: () => Promise<void> } {
  let running: Promise<void> | null = null;
  let stopped = false;
  const tick = () => {
    if (running || stopped) return;
    running = sweepUnusedMedia(deps.db, deps.storage)
      .then((report) => {
        if (report.deleted + report.failed > 0) {
          deps.log.info({ event: 'image.sweep', ...report }, 'Unused images and videos swept');
        }
      })
      .catch((err: unknown) =>
        deps.log.error(
          { event: 'image.sweep_failed', error: err instanceof Error ? err.name : 'unknown' },
          'Image sweep failed',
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
