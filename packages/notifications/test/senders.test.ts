import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMemorySender,
  createOutboxSender,
  createResendSender,
  EmailSendError,
  RESEND_EMAILS_URL,
} from '../src/index';

const API_KEY = 're_test_key_that_must_never_leak';
const FROM = 'Kumpas <no-reply@mail.example.test>';
const message = { to: 'person@example.test', subject: 'Hello', text: 'Plain body' };

/** The JSON body the sender passed to fetch. */
function sentBody(init: RequestInit | undefined): Record<string, unknown> {
  if (typeof init?.body !== 'string') throw new Error('Expected a string request body');
  return JSON.parse(init.body) as Record<string, unknown>;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('createResendSender', () => {
  it('posts the message to Resend with a bearer key and returns the message ID', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, { id: 'msg_1' }));
    const sender = createResendSender({ apiKey: API_KEY, from: FROM, fetch: fetchMock });

    await expect(sender.send({ ...message, html: '<p>Hi</p>' })).resolves.toEqual({
      id: 'msg_1',
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(RESEND_EMAILS_URL);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({
      authorization: `Bearer ${API_KEY}`,
      'content-type': 'application/json',
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(sentBody(init)).toEqual({
      from: FROM,
      to: ['person@example.test'],
      subject: 'Hello',
      text: 'Plain body',
      html: '<p>Hi</p>',
    });
  });

  it('sends under the given name and with a Reply-To, from the configured address', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, { id: 'msg_3' }));
    await createResendSender({ apiKey: API_KEY, from: FROM, fetch: fetchMock }).send({
      ...message,
      senderName: 'Island Tours',
      replyTo: 'hello@islandtours.example.test',
    });
    expect(sentBody(fetchMock.mock.calls[0]?.[1])).toMatchObject({
      from: '"Island Tours" <no-reply@mail.example.test>',
      reply_to: 'hello@islandtours.example.test',
    });
  });

  it('leaves out a Reply-To that is not one plain address', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, { id: 'msg_4' }));
    await createResendSender({ apiKey: API_KEY, from: FROM, fetch: fetchMock }).send({
      ...message,
      replyTo: 'a@b.test, c@d.test',
    });
    const body = sentBody(fetchMock.mock.calls[0]?.[1]);
    expect(body).not.toHaveProperty('reply_to');
    expect(body.from).toBe(FROM);
  });

  it('omits html when the message has none', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, { id: 'msg_2' }));
    await createResendSender({ apiKey: API_KEY, from: FROM, fetch: fetchMock }).send(message);
    expect(sentBody(fetchMock.mock.calls[0]?.[1])).not.toHaveProperty('html');
  });

  it('sends an idempotency key only when given one', async () => {
    // A fresh response each time: a body can be read once.
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(() => Promise.resolve(jsonResponse(200, { id: 'msg_3' })));
    const sender = createResendSender({ apiKey: API_KEY, from: FROM, fetch: fetchMock });
    await sender.send(message, { idempotencyKey: 'outbox-1' });
    await sender.send(message);
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ 'idempotency-key': 'outbox-1' });
    expect(fetchMock.mock.calls[1]?.[1]?.headers).not.toHaveProperty('idempotency-key');
  });

  it('throws EmailSendError with the status, without echoing the response, key or recipient', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        jsonResponse(422, { message: `Invalid to: ${message.to}`, name: 'validation_error' }),
      );
    const sender = createResendSender({ apiKey: API_KEY, from: FROM, fetch: fetchMock });

    const error = await sender.send(message).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as EmailSendError).status).toBe(422);
    const text = String((error as Error).message);
    expect(text).toContain('HTTP 422');
    expect(text).not.toContain(API_KEY);
    expect(text).not.toContain(message.to);
  });

  it('throws EmailSendError when the response has no message ID', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, { ok: true }));
    const sender = createResendSender({ apiKey: API_KEY, from: FROM, fetch: fetchMock });
    await expect(sender.send(message)).rejects.toThrow('unexpected response');
  });

  it('reports a timeout without the key', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new DOMException(`aborted for ${API_KEY}`, 'TimeoutError'));
    const sender = createResendSender({ apiKey: API_KEY, from: FROM, fetch: fetchMock });
    const error = await sender.send(message).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as Error).message).toBe('Resend request failed: timed out');
  });

  it('reports a network error without the underlying message', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError(`fetch failed ${API_KEY}`));
    const sender = createResendSender({ apiKey: API_KEY, from: FROM, fetch: fetchMock });
    await expect(sender.send(message)).rejects.toThrow('Resend request failed: network error');
  });

  it('aborts a request that exceeds the timeout', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
        }),
    );
    const sender = createResendSender({
      apiKey: API_KEY,
      from: FROM,
      timeoutMs: 20,
      fetch: fetchMock,
    });
    await expect(sender.send(message)).rejects.toThrow('timed out');
  });
});

describe('createMemorySender', () => {
  it('captures messages and can be cleared', async () => {
    const sender = createMemorySender();
    const { id } = await sender.send(message);
    expect(sender.sent).toEqual([{ ...message, id }]);
    sender.clear();
    expect(sender.sent).toHaveLength(0);
  });
});

describe('createOutboxSender', () => {
  let directory = '';

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it('writes one private file per message and returns its path', async () => {
    directory = join(await mkdtemp(join(tmpdir(), 'agova-outbox-')), 'outbox');
    const sender = createOutboxSender({ directory, from: FROM });

    const { id } = await sender.send({ ...message, html: '<p>Hi</p>' });

    expect(id.startsWith(directory)).toBe(true);
    const content = await readFile(id, 'utf8');
    expect(content).toContain(`From: ${FROM}`);
    expect(content).toContain('To: person@example.test');
    expect(content).toContain('Subject: Hello');
    expect(content).toContain('Plain body');
    expect(content).toContain('<p>Hi</p>');
    expect((await stat(id)).mode & 0o777).toBe(0o600);
  });
});
