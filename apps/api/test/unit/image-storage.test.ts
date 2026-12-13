import { describe, expect, it } from 'vitest';
import {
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
};

/** Records each request R2 would get, and answers with `status`. */
function fakeR2(status = 200) {
  const requests: Request[] = [];
  const fetchImpl = ((input: Request) => {
    requests.push(input);
    return Promise.resolve(new Response(null, { status }));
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
    await storage.delete(key);
    await storage.delete(key);
    expect(storage.objects.size).toBe(0);
  });

  it('refuses a key the API did not make', async () => {
    const storage = createMemoryImageStorage('http://media.localhost');
    await expect(storage.put('../secret', new Uint8Array(), 'image/webp')).rejects.toThrow(
      'Not an image key',
    );
    expect(() => storage.url('i/x.webp')).toThrow('Not an image key');
  });
});

describe('R2 storage', () => {
  it('puts a signed object at the bucket, cacheable for good', async () => {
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
    expect(request?.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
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
