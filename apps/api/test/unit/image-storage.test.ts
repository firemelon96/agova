import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { localMediaRouter } from '../../src/media/local-media';
import {
  createDiskImageStorage,
  createImageStorage,
  createMemoryImageStorage,
  createR2ImageStorage,
  ImageStorageError,
  newImageKey,
  type R2Settings,
} from '../../src/media/storage';

const R2: R2Settings = {
  accountId: '0123456789abcdef0123456789abcdef',
  accessKeyId: 'access-key-id-0123456789',
  secretAccessKey: 'secret-access-key-0123456789abcdef-xyz',
  bucket: 'kumpas-media',
  publicUrl: 'https://media.example.com',
  purge: null,
};

const PURGE = {
  zoneId: 'fedcba9876543210fedcba9876543210',
  token: 'purge-token-0123456789abcdef-0123456789',
};

/**
 * Records each request R2 and Cloudflare's API would get. R2 answers with `status`; the purge
 * call with `purgeStatus` and `purgeBody`.
 */
function fakeR2(status = 200, purgeStatus = 200, purgeBody: unknown = { success: true }) {
  const requests: Request[] = [];
  const fetchImpl = ((input: Request) => {
    requests.push(input);
    return Promise.resolve(
      input.url.startsWith('https://api.cloudflare.com/')
        ? new Response(JSON.stringify(purgeBody), { status: purgeStatus })
        : new Response(null, { status }),
    );
  }) as typeof fetch;
  return { requests, fetchImpl };
}

describe('newImageKey', () => {
  it('is random, and names neither business nor file', () => {
    const a = newImageKey();
    expect(a).toMatch(/^i\/[0-9a-f-]{36}\.webp$/);
    expect(newImageKey()).not.toBe(a);
  });
});

describe('memory storage', () => {
  it('keeps, gives the address of, and deletes an object', async () => {
    const storage = createMemoryImageStorage('http://media.localhost');
    const key = newImageKey();
    await storage.put(key, new Uint8Array([1, 2, 3]), 'image/webp');
    expect(storage.objects.get(key)).toEqual({
      body: new Uint8Array([1, 2, 3]),
      contentType: 'image/webp',
    });
    expect(storage.url(key)).toBe(`http://media.localhost/${key}`);
    expect(await storage.get(key)).toEqual(new Uint8Array([1, 2, 3]));
    await storage.delete(key);
    await storage.delete(key);
    expect(storage.objects.size).toBe(0);
    expect(await storage.get(key)).toBeNull();
  });

  it('refuses a key the API did not make', async () => {
    const storage = createMemoryImageStorage('http://media.localhost');
    await expect(storage.put('../secret', new Uint8Array(), 'image/webp')).rejects.toThrow(
      'Not an image key',
    );
    expect(() => storage.url('i/x.webp')).toThrow('Not an image key');
  });
});

describe('disk storage', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kumpas-photos-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const body = new Uint8Array([1, 2, 3]);

  it('keeps an object across restarts, and deletes it', async () => {
    const key = newImageKey();
    await createDiskImageStorage('http://media.localhost', dir).put(key, body, 'image/webp');

    const restarted = createDiskImageStorage('http://media.localhost', dir);
    expect(await restarted.get(key)).toEqual(body);
    expect(restarted.url(key)).toBe(`http://media.localhost/${key}`);
    await restarted.delete(key);
    await restarted.delete(key);
    expect(await restarted.get(key)).toBeNull();
  });

  it('never leaves its folder', async () => {
    const storage = createDiskImageStorage('http://media.localhost', dir);
    for (const key of ['../secret', 'i/../../secret.webp', '/etc/hosts']) {
      await expect(storage.put(key, body, 'image/webp')).rejects.toThrow('Not an image key');
      await expect(storage.get(key)).rejects.toThrow('Not an image key');
      await expect(storage.delete(key)).rejects.toThrow('Not an image key');
    }
    expect(await readdir(dir)).toEqual([]);
  });

  it('is served by the API, only for keys it made', async () => {
    const storage = createDiskImageStorage('http://media.localhost', dir);
    const key = newImageKey();
    await storage.put(key, body, 'image/webp');
    const app = express().use(localMediaRouter(storage));

    const res = await request(app).get(`/${key}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/webp');
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
    expect(new Uint8Array(res.body as Buffer)).toEqual(body);
    for (const path of [`/${newImageKey()}`, '/i/..%2F..%2Fpackage.json', '/i/x.webp']) {
      expect((await request(app).get(path)).status).toBe(404);
    }
  });
});

describe('R2 storage', () => {
  it('puts a signed object at the bucket, cacheable for a day', async () => {
    const r2 = fakeR2();
    const storage = createR2ImageStorage(R2, r2.fetchImpl);
    const key = newImageKey();
    await storage.put(key, new Uint8Array([9, 8, 7]), 'image/webp');

    const [request] = r2.requests;
    expect(request?.method).toBe('PUT');
    expect(request?.url).toBe(
      `https://${R2.accountId}.r2.cloudflarestorage.com/kumpas-media/${key}`,
    );
    expect(request?.headers.get('content-type')).toBe('image/webp');
    expect(request?.headers.get('cache-control')).toBe('public, max-age=86400');
    // Signed with the access key ID (AWS Signature Version 4); the secret itself is never sent.
    const authorization = request?.headers.get('authorization') ?? '';
    expect(authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=access-key-id-0123456789\//);
    expect(authorization).toContain('/auto/s3/aws4_request');
    expect(JSON.stringify([...(request?.headers ?? [])])).not.toContain(R2.secretAccessKey);
    expect(new Uint8Array(await request!.arrayBuffer())).toEqual(new Uint8Array([9, 8, 7]));
    expect(storage.url(key)).toBe(`https://media.example.com/${key}`);
  });

  it('deletes, and takes an object already gone as deleted', async () => {
    const key = newImageKey();
    const done = fakeR2(204);
    await createR2ImageStorage(R2, done.fetchImpl).delete(key);
    expect(done.requests[0]?.method).toBe('DELETE');
    await createR2ImageStorage(R2, fakeR2(404).fetchImpl).delete(key);
    // Without purge settings, Cloudflare's API is not called.
    expect(done.requests).toHaveLength(1);
  });

  it("clears a deleted photo's address from Cloudflare's cache", async () => {
    const key = newImageKey();
    const r2 = fakeR2(204);
    await createR2ImageStorage({ ...R2, purge: PURGE }, r2.fetchImpl).delete(key);
    const [remove, purge] = r2.requests;
    expect(remove?.method).toBe('DELETE');
    expect(purge?.method).toBe('POST');
    expect(purge?.url).toBe(
      `https://api.cloudflare.com/client/v4/zones/${PURGE.zoneId}/purge_cache`,
    );
    expect(purge?.headers.get('authorization')).toBe(`Bearer ${PURGE.token}`);
    expect(await purge?.json()).toEqual({ files: [`https://media.example.com/${key}`] });
    // Also when the object was already gone: an earlier clear may have failed.
    const gone = fakeR2(404);
    await createR2ImageStorage({ ...R2, purge: PURGE }, gone.fetchImpl).delete(key);
    expect(gone.requests).toHaveLength(2);
  });

  it('reports a failed clear, so the sweep tries again, without the token', async () => {
    const key = newImageKey();
    for (const fake of [
      fakeR2(204, 403, { success: false }),
      fakeR2(204, 200, { success: false }),
      fakeR2(204, 502, 'not json'),
    ]) {
      const failed: unknown = await createR2ImageStorage({ ...R2, purge: PURGE }, fake.fetchImpl)
        .delete(key)
        .catch((err: unknown) => err);
      expect(failed).toBeInstanceOf(ImageStorageError);
      expect((failed as ImageStorageError).operation).toBe('purge');
      expect((failed as Error).message).not.toContain(PURGE.token);
    }
  });

  it('reports a refusal by call and status, never the key or a secret', async () => {
    const key = newImageKey();
    const put = createR2ImageStorage(R2, fakeR2(403).fetchImpl).put(key, new Uint8Array(), 'x');
    await expect(put).rejects.toBeInstanceOf(ImageStorageError);
    await expect(put).rejects.toThrow('Image storage put failed with HTTP 403');
    const failed: unknown = await createR2ImageStorage(R2, fakeR2(500).fetchImpl)
      .delete(key)
      .catch((err: unknown) => err);
    expect(failed).toBeInstanceOf(ImageStorageError);
    const { message } = failed as ImageStorageError;
    expect(message).toBe('Image storage delete failed with HTTP 500');
    expect(message).not.toContain(key);
  });

  it('reads an object back, and takes a missing one as none', async () => {
    const key = newImageKey();
    const bytes = new Uint8Array([4, 5, 6]);
    const requests: Request[] = [];
    const fetchImpl = ((input: Request) => {
      requests.push(input);
      return Promise.resolve(new Response(bytes, { status: 200 }));
    }) as typeof fetch;
    expect(await createR2ImageStorage(R2, fetchImpl).get(key)).toEqual(bytes);
    expect(requests[0]?.method).toBe('GET');
    expect(requests[0]?.url).toBe(
      `https://${R2.accountId}.r2.cloudflarestorage.com/kumpas-media/${key}`,
    );
    expect(requests[0]?.headers.get('authorization')).toMatch(/^AWS4-HMAC-SHA256 /);
    expect(await createR2ImageStorage(R2, fakeR2(404).fetchImpl).get(key)).toBeNull();
    await expect(createR2ImageStorage(R2, fakeR2(500).fetchImpl).get(key)).rejects.toThrow(
      new ImageStorageError('get', 500),
    );
  });

  it('refuses a key the API did not make, before sending anything', async () => {
    const r2 = fakeR2();
    await expect(
      createR2ImageStorage(R2, r2.fetchImpl).put('other/../../bucket', new Uint8Array(), 'x'),
    ).rejects.toThrow('Not an image key');
    expect(r2.requests).toHaveLength(0);
  });
});

describe('createImageStorage', () => {
  it('follows the settings: R2, memory, or off', () => {
    expect(createImageStorage({ storage: 'off' })).toBeNull();
    const memory = createImageStorage({ storage: 'memory', publicUrl: 'http://media.localhost' });
    expect(memory?.url('i/00000000-0000-4000-8000-000000000000.webp')).toBe(
      'http://media.localhost/i/00000000-0000-4000-8000-000000000000.webp',
    );
    const r2 = createImageStorage({ storage: 'r2', ...R2 });
    expect(r2?.url('i/00000000-0000-4000-8000-000000000000.webp')).toBe(
      'https://media.example.com/i/00000000-0000-4000-8000-000000000000.webp',
    );
  });
});
