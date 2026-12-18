import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { REDACTED, redactUrl, requestLogSerializers } from '../../src/redact';
import { buildTestApp } from '../helpers';

const TOKEN = 'tok3nValueThatMustNeverBeLogged';

describe('redactUrl', () => {
  it.each([
    ['/api/v1/health', '/api/v1/health'],
    [`/api/v1/health?token=${TOKEN}`, `/api/v1/health?token=${REDACTED}`],
    [`/x?a=1&token=${TOKEN}&b=`, `/x?a=${REDACTED}&token=${REDACTED}&b=${REDACTED}`],
    [`/x?${TOKEN}`, `/x?${REDACTED}`],
    [
      `/api/auth/reset-password/${TOKEN}?callbackURL=%2Freset-password`,
      `/api/auth/reset-password/${REDACTED}?callbackURL=${REDACTED}`,
    ],
    [
      `http://localhost:3000/reset-password?token=${TOKEN}`,
      `http://localhost:3000/reset-password?token=${REDACTED}`,
    ],
    [
      `/api/v1/webhooks/paymongo/0194a2b3-0000-7000-8000-000000000001/${TOKEN}`,
      `/api/v1/webhooks/paymongo/0194a2b3-0000-7000-8000-000000000001/${REDACTED}`,
    ],
    [
      '/api/v1/webhooks/paymongo/0194a2b3-0000-7000-8000-000000000001',
      '/api/v1/webhooks/paymongo/0194a2b3-0000-7000-8000-000000000001',
    ],
    [`/page#${TOKEN}`, `/page#${REDACTED}`],
    ['/reset-password', '/reset-password'],
    ['/x?', '/x?'],
  ])('%s -> %s', (input, expected) => {
    expect(redactUrl(input)).toBe(expected);
  });
});

describe('requestLogSerializers', () => {
  it('redacts the URL, query, splat param and Referer without touching the live headers', () => {
    const headers = { referer: `http://localhost:3000/reset-password?token=${TOKEN}`, host: 'x' };
    const out = requestLogSerializers.req({
      url: `/api/auth/reset-password/${TOKEN}`,
      query: { token: TOKEN },
      params: { splat: ['reset-password', TOKEN] },
      headers,
    });
    expect(JSON.stringify(out)).not.toContain(TOKEN);
    expect(out.headers).toMatchObject({ host: 'x' });
    expect(headers.referer).toContain(TOKEN);
  });

  it('redacts the response Location header', () => {
    const out = requestLogSerializers.res({
      statusCode: 302,
      headers: { location: `/reset-password?token=${TOKEN}`, 'content-type': 'text/plain' },
    });
    expect(out.headers).toEqual({
      location: `/reset-password?token=${REDACTED}`,
      'content-type': 'text/plain',
    });
  });
});

describe('request logging', () => {
  it('never writes a token from the query string or Referer to the log', async () => {
    const { app, logs } = buildTestApp();
    await request(app)
      .get(`/api/v1/health?token=${TOKEN}`)
      .set('referer', `http://localhost:3000/reset-password?token=${TOKEN}`);
    const output = logs();
    expect(output).toContain('/api/v1/health?token=[REDACTED]');
    expect(output).not.toContain(TOKEN);
  });

  it('never writes a token from a reset-password path to the log', async () => {
    const { app, logs } = buildTestApp();
    // The unit-test database is unreachable, so this request fails; it is still logged.
    await request(app).get(`/api/auth/reset-password/${TOKEN}?callbackURL=%2Freset-password`);
    const output = logs();
    expect(output).toContain('/api/auth/reset-password/[REDACTED]');
    expect(output).not.toContain(TOKEN);
  });
});
