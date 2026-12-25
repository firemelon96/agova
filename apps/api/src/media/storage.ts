import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AwsClient } from 'aws4fetch';
import type { ImageSettings } from '../env';

/**
 * Where images are kept (ADR-0018): Cloudflare R2, or memory or a folder outside production.
 * The API writes and deletes; guests and staff read each object from its public address.
 */
export interface ImageStorage {
  /** Stores an object under `key`, replacing none: keys are new each time (newImageKey). */
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  /** Deletes the object; one already gone is not an error. */
  delete(key: string): Promise<void>;
  /** The object's bytes, or null if there is none (for the link preview picture). */
  get(key: string): Promise<Uint8Array | null>;
  /** The object's public address. */
  url(key: string): string;
}

/**
 * A new, random object key. It names neither the business nor the file (ADR-0018 decision 1), so
 * a photo's address cannot be guessed from another's.
 */
export function newImageKey(): string {
  return `i/${randomUUID()}.webp`;
}

// A key the API made: "i/<uuid>.webp". Anything else is refused before it reaches a URL.
const KEY = /^i\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/;

/** Whether this is a key the API makes. */
export function isImageKey(key: string): boolean {
  return KEY.test(key);
}

function checkKey(key: string): string {
  if (!KEY.test(key)) throw new Error('Not an image key');
  return key;
}

/**
 * How long browsers, Cloudflare and the web app's resized copies may keep a photo: a day (owner
 * decision, 2026-12-13). Removal clears Cloudflare's copy at once; the others are gone within a
 * day. Objects never change under a key, so nothing goes stale before then.
 */
export const IMAGE_CACHE_CONTROL = 'public, max-age=86400';

/** Kept on this computer, so the API serves the photos itself (localMediaRouter). */
export interface LocalImageStorage extends ImageStorage {
  readonly servedByApi: true;
}

export function isLocalImageStorage(storage: ImageStorage): storage is LocalImageStorage {
  return 'servedByApi' in storage;
}

/** In memory: for tests, and for local development without a Cloudflare account. */
export interface MemoryImageStorage extends LocalImageStorage {
  readonly objects: Map<string, { body: Uint8Array; contentType: string }>;
}

export function createMemoryImageStorage(publicUrl: string): MemoryImageStorage {
  const objects = new Map<string, { body: Uint8Array; contentType: string }>();
  return {
    servedByApi: true,
    objects,
    // Async, so a bad key is a rejected promise here too, as with R2.
    async put(key, body, contentType) {
      await Promise.resolve();
      objects.set(checkKey(key), { body: new Uint8Array(body), contentType });
    },
    async delete(key) {
      await Promise.resolve();
      objects.delete(checkKey(key));
    },
    async get(key) {
      await Promise.resolve();
      return objects.get(checkKey(key))?.body ?? null;
    },
    url: (key) => `${publicUrl}/${checkKey(key)}`,
  };
}

/** In a folder: for staging on a developer's computer, where photos should outlast a restart. */
export function createDiskImageStorage(publicUrl: string, dir: string): LocalImageStorage {
  // checkKey allows only "i/<uuid>.webp", so a key can't lead out of the folder.
  const path = (key: string) => join(dir, checkKey(key));
  return {
    servedByApi: true,
    async put(key, body) {
      const file = path(key);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, body);
    },
    async delete(key) {
      await rm(path(key), { force: true });
    },
    async get(key) {
      try {
        return new Uint8Array(await readFile(path(key)));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw err;
      }
    },
    url: (key) => `${publicUrl}/${checkKey(key)}`,
  };
}

export interface R2Settings {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** The bucket's public origin, such as https://media.example.com. */
  publicUrl: string;
  /** Clears a deleted photo's address from Cloudflare's cache; null: not set up. */
  purge: { zoneId: string; token: string } | null;
}

const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';

/**
 * A storage call R2 refused. Says which call and R2's HTTP status, never a key or a secret. The
 * status is `providerStatus`, not `status`: the error handler reads `status` as the answer's, and
 * R2 refusing is the server's failure (500, logged as an error), never the uploader's.
 */
export class ImageStorageError extends Error {
  constructor(
    readonly operation: 'put' | 'delete' | 'purge' | 'get',
    readonly providerStatus: number,
  ) {
    super(`Image storage ${operation} failed with HTTP ${providerStatus}`);
    this.name = 'ImageStorageError';
  }
}

/** Cloudflare R2 through its S3 API, signed with the bucket's access key. */
export function createR2ImageStorage(
  settings: R2Settings,
  fetchImpl: typeof fetch = fetch,
): ImageStorage {
  const client = new AwsClient({
    accessKeyId: settings.accessKeyId,
    secretAccessKey: settings.secretAccessKey,
    service: 's3',
    region: 'auto',
  });
  const endpoint = `https://${settings.accountId}.r2.cloudflarestorage.com/${settings.bucket}`;
  const send = async (request: Request) => fetchImpl(await client.sign(request));
  return {
    async put(key, body, contentType) {
      const response = await send(
        new Request(`${endpoint}/${checkKey(key)}`, {
          method: 'PUT',
          body,
          headers: { 'content-type': contentType, 'cache-control': IMAGE_CACHE_CONTROL },
        }),
      );
      if (!response.ok) throw new ImageStorageError('put', response.status);
    },
    async delete(key) {
      const response = await send(
        new Request(`${endpoint}/${checkKey(key)}`, { method: 'DELETE' }),
      );
      // R2 answers 204 for a delete, also for an object already gone; 404 is gone too.
      if (!response.ok && response.status !== 404) {
        throw new ImageStorageError('delete', response.status);
      }
      // Then Cloudflare's cached copy, so the photo stops loading at once. A failure throws, and
      // the caller keeps the image for the sweep, which deletes (404 is gone) and clears again.
      if (settings.purge) {
        const purge = await fetchImpl(
          new Request(`${CLOUDFLARE_API}/zones/${settings.purge.zoneId}/purge_cache`, {
            method: 'POST',
            headers: {
              authorization: `Bearer ${settings.purge.token}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify({ files: [`${settings.publicUrl}/${checkKey(key)}`] }),
          }),
        );
        const result = (await purge.json().catch(() => null)) as { success?: unknown } | null;
        if (!purge.ok || result?.success !== true) {
          throw new ImageStorageError('purge', purge.status);
        }
      }
    },
    async get(key) {
      const response = await send(new Request(`${endpoint}/${checkKey(key)}`, { method: 'GET' }));
      if (response.status === 404) return null;
      if (!response.ok) throw new ImageStorageError('get', response.status);
      return new Uint8Array(await response.arrayBuffer());
    },
    url: (key) => `${settings.publicUrl}/${checkKey(key)}`,
  };
}

/** Picks the storage from validated settings (ADR-0018). Null: photo uploads are off. */
export function createImageStorage(
  settings: ImageSettings,
  fetchImpl: typeof fetch = fetch,
): ImageStorage | null {
  switch (settings.storage) {
    case 'r2':
      return createR2ImageStorage(settings, fetchImpl);
    case 'memory':
      return createMemoryImageStorage(settings.publicUrl);
    case 'disk':
      return createDiskImageStorage(settings.publicUrl, settings.dir);
    case 'off':
      return null;
  }
}
