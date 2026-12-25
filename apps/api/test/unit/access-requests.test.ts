import { EmailSendError } from '@agova/notifications';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ACCESS_REQUESTS_PER_CLIENT_PER_HOUR } from '../../src/access-requests/routes';
import { buildTestApp } from '../helpers';

const body = {
  plan: 'WEBSITE',
  fullName: 'Ana Reyes',
  phone: '0917 555 0142',
  email: 'Ana@Example.test',
  businessName: 'El Nido Tours',
  slug: 'el-nido-tours',
  town: 'El Nido',
  website: '',
  offers: ['ISLAND_HOPPING', 'DIVING'],
  paymongo: 'NOT_YET',
  consent: true,
};
const CONTACT = 'hello@kumpas.test';
const post = (app: Parameters<typeof request>[0], json: unknown = body) =>
  request(app)
    .post('/api/v1/access-requests')
    .set('Origin', 'http://localhost:3000')
    .send(json as object);

describe('POST /api/v1/access-requests', () => {
  it('emails the request to Kumpas, with replies going to the person', async () => {
    const { app, emails, logs } = buildTestApp({ contactEmail: CONTACT });
    const res = await post(app);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ sent: true });
    expect(emails.sent).toHaveLength(1);
    const [email] = emails.sent;
    expect(email).toMatchObject({
      to: CONTACT,
      replyTo: 'ana@example.test',
      subject: 'Access request: El Nido Tours',
    });
    for (const text of ['Ana Reyes', '/b/el-nido-tours', 'Island hopping, Diving', 'Not yet']) {
      expect(email?.text).toContain(text);
    }
    const logged = JSON.stringify(logs());
    expect(logged).not.toContain('Ana Reyes');
    expect(logged.toLowerCase()).not.toContain('ana@example.test');
  });

  it('gives the same details the same key, so a double click is one email', async () => {
    const { app, emails } = buildTestApp({ contactEmail: CONTACT });
    await post(app);
    await post(app);
    await post(app, { ...body, town: 'Coron' });
    const keys = emails.sent.map((e) => e.idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('refuses a request without consent, or with fields it does not ask for', async () => {
    const { app, emails } = buildTestApp({ contactEmail: CONTACT });
    expect((await post(app, { ...body, consent: false })).status).toBe(400);
    expect((await post(app, { ...body, paymongoKey: 'x' })).status).toBe(400);
    expect((await post(app, { ...body, businessName: 'A\r\nBcc: x@y.z' })).status).toBe(400);
    expect(emails.sent).toHaveLength(0);
  });

  it('says so when the email fails or there is nowhere to send it', async () => {
    const failing = buildTestApp({
      contactEmail: CONTACT,
      emailSender: { send: () => Promise.reject(new EmailSendError('Refused', 500)) },
    });
    const res = await post(failing.app);
    expect(res.status).toBe(503);
    expect(JSON.stringify(failing.logs())).toContain('access_request.failed');
    expect(JSON.stringify(failing.logs())).not.toContain('Ana Reyes');
    expect((await post(buildTestApp({}).app)).status).toBe(503);
  });

  it('refuses another site and a client that sends too many', async () => {
    const { app } = buildTestApp({ contactEmail: CONTACT });
    const other = await request(app)
      .post('/api/v1/access-requests')
      .set('Origin', 'https://evil.example')
      .send(body);
    expect(other.status).toBe(403);
    const statuses: number[] = [];
    for (let i = 0; i <= ACCESS_REQUESTS_PER_CLIENT_PER_HOUR; i += 1) {
      statuses.push((await post(app)).status);
    }
    expect(statuses.at(-1)).toBe(429);
  });
});
