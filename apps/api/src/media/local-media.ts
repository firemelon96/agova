import { Router } from 'express';
import { handle } from '../http';
import { IMAGE_CACHE_CONTROL, isImageKey, type LocalImageStorage } from './storage';

/**
 * Serves photos kept in memory or on disk, so local development and staging show them without a
 * Cloudflare account (ADR-0018). Mounted only for those storages, which production refuses
 * (env.ts): there R2 serves photos from its own origin. Answers only keys the API makes, never a
 * path.
 */
export function localMediaRouter(storage: LocalImageStorage): Router {
  const router = Router();
  router.get(
    '/i/:file',
    handle(async (req, res) => {
      const key = `i/${String(req.params['file'])}`;
      const body = isImageKey(key) ? await storage.get(key) : null;
      if (!body) {
        res.status(404).end();
        return;
      }
      // Every key the API makes is a WebP.
      res
        .status(200)
        .type('image/webp')
        .setHeader('cache-control', IMAGE_CACHE_CONTROL)
        .send(Buffer.from(body));
    }),
  );
  return router;
}
