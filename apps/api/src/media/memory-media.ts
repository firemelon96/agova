import { Router } from 'express';
import { IMAGE_CACHE_CONTROL, isMediaKey, type MemoryImageStorage } from './storage';

/**
 * Serves photos and videos kept in memory, so local development shows them without a Cloudflare account
 * (ADR-0018). Mounted only when the storage is in memory, which production refuses (env.ts):
 * there R2 serves photos from its own origin. Answers only keys the API makes, never a path.
 */
export function memoryMediaRouter(storage: MemoryImageStorage): Router {
  const router = Router();
  router.get('/:folder/:file', (req, res) => {
    const key = `${req.params.folder}/${req.params.file}`;
    const object = isMediaKey(key) ? storage.objects.get(key) : undefined;
    if (!object) {
      res.status(404).end();
      return;
    }
    const body = Buffer.from(object.body);
    res.type(object.contentType).setHeader('cache-control', IMAGE_CACHE_CONTROL);
    res.setHeader('accept-ranges', 'bytes');
    // Browsers ask for parts of a video (Safari plays none without them), as R2 answers.
    const ranges = req.range(body.byteLength);
    const range = Array.isArray(ranges) && ranges.length === 1 ? ranges[0] : undefined;
    if (!range) {
      res.status(200).send(body);
      return;
    }
    res
      .status(206)
      .setHeader('content-range', `bytes ${range.start}-${range.end}/${body.byteLength}`)
      .send(body.subarray(range.start, range.end + 1));
  });
  return router;
}
