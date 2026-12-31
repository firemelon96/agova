import { once } from 'node:events';
import { connect, type AddressInfo } from 'node:net';
import express, { type Request } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readPhotoUpload, readPosterUpload, readVideoUpload } from '../../src/media/upload';
import { limitTransfers, VIDEOS_BUSY } from '../../src/media/video-routes';

// A real server and raw bytes: a client library only sends whole forms.
const app = express();
const readers: Record<string, (req: Request) => Promise<unknown>> = {
  photo: readPhotoUpload,
  poster: readPosterUpload,
  video: readVideoUpload,
};
app.post('/:field', (req, res) => {
  readers[req.params.field]!(req).then(
    () => res.status(200).end(),
    (err: Error) => res.status(400).send(err.message),
  );
});
const server = app.listen(0, '127.0.0.1');
beforeAll(async () => {
  if (!server.listening) await once(server, 'listening');
});
afterAll(() => server.close());

async function sendRaw(path: string, body: string): Promise<string> {
  const socket = connect((server.address() as AddressInfo).port, '127.0.0.1');
  socket.write(
    `POST /${path} HTTP/1.1\r\nHost: a\r\nContent-Type: multipart/form-data; boundary=x\r\n` +
      `Content-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`,
  );
  let answer = '';
  socket.on('data', (chunk) => (answer += chunk.toString()));
  await once(socket, 'close');
  return answer;
}

describe('an upload that ends inside a file', () => {
  // Without a listener on the file's stream, this ended the whole API process.
  it.each(['photo', 'poster', 'video', 'unknown-field'])('is refused: %s', async (field) => {
    const part = `--x\r\nContent-Disposition: form-data; name="${field}"; filename="a"\r\n\r\nabc`;
    const answer = await sendRaw(field === 'unknown-field' ? 'photo' : field, part);
    expect(answer).toContain('400 Bad Request');
  });
});

describe('limitTransfers', () => {
  it('refuses past its places, and frees one when an answer ends', async () => {
    const held: (() => void)[] = [];
    const busy = express();
    busy.get('/', limitTransfers(2), (_req, res) => {
      held.push(() => res.end());
    });
    busy.use(((err: Error, _req, res, _next) => {
      res.status(503).send(err.message);
    }) as express.ErrorRequestHandler);
    const listening = busy.listen(0, '127.0.0.1');
    try {
      const both = Promise.all([request(listening).get('/'), request(listening).get('/')]);
      await expect.poll(() => held.length).toBe(2);
      const third = await request(listening).get('/');
      expect(third.status).toBe(503);
      expect(third.text).toBe(VIDEOS_BUSY);
      held.forEach((end) => end());
      await both;
      const next = request(listening)
        .get('/')
        .then((res) => res.status);
      await expect.poll(() => held.length).toBe(3);
      held[2]!();
      expect(await next).toBe(200);
    } finally {
      listening.close();
    }
  });
});
