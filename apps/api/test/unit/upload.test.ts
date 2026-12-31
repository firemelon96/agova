import { once } from 'node:events';
import { connect, type AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readPhotoUpload } from '../../src/media/upload';

// A real server and raw bytes: a client library only sends whole forms.
const app = express();
app.post('/', (req, res) => {
  readPhotoUpload(req).then(
    () => res.status(200).end(),
    (err: Error) => res.status(400).send(err.message),
  );
});
const server = app.listen(0, '127.0.0.1');
beforeAll(async () => {
  if (!server.listening) await once(server, 'listening');
});
afterAll(() => server.close());

async function sendRaw(body: string): Promise<string> {
  const socket = connect((server.address() as AddressInfo).port, '127.0.0.1');
  socket.write(
    'POST / HTTP/1.1\r\nHost: a\r\nContent-Type: multipart/form-data; boundary=x\r\n' +
      `Content-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`,
  );
  let answer = '';
  socket.on('data', (chunk) => (answer += chunk.toString()));
  await once(socket, 'close');
  return answer;
}

describe('an upload that ends inside a file', () => {
  // Without a listener on the file's stream, this ended the whole API process.
  it.each(['photo', 'unknown-field'])('is refused: %s', async (field) => {
    const part = `--x\r\nContent-Disposition: form-data; name="${field}"; filename="a"\r\n\r\nabc`;
    expect(await sendRaw(part)).toContain('400 Bad Request');
  });
});
