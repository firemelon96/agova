import { Router } from 'express';
import { IMAGE_CACHE_CONTROL, isImageKey, type MemoryImageStorage } from './storage';

/**
 * Serves photos kept in memory, so local development shows them without a Cloudflare account
 * (ADR-0018). Mounted only when the storage is in memory, which production refuses (env.ts):
 * there R2 serves photos from its own origin. Answers only keys the API makes, never a path.
 */
export function memoryMediaRouter(storage: MemoryImageStorage): Router {
  const router = Router();
  router.get('/i/:file', (req, res) => {
    const key = `i/${req.params.file}`;
    const object = isImageKey(key) ? storage.objects.get(key) : undefined;
    if (!object) {
      res.status(404).end();
      return;
    }
    res
      .status(200)
      .type(object.contentType)
      .setHeader('cache-control', IMAGE_CACHE_CONTROL)
      .send(Buffer.from(object.body));
  });
  return router;
}
