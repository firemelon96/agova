import { createTransport, type BaseTransportOptions } from '@sentry/core';
import { describe, expect, it } from 'vitest';
import { createErrorReporter, scrubText } from '../src/index';

const DSN = 'https://public@o1.ingest.de.sentry.io/1';

/** A transport that keeps each envelope's text instead of sending it. */
function capturing() {
  const sent: string[] = [];
  const transport = (options: BaseTransportOptions) =>
    createTransport(options, (request) => {
      sent.push(
        typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body),
      );
      return Promise.resolve({ statusCode: 200 });
    });
  return { sent, transport };
}

function events(sent: string[]): Record<string, unknown>[] {
  return sent.flatMap((envelope) =>
    envelope
      .split('\n')
      .filter((line) => line.startsWith('{') && line.includes('"exception"'))
      .map((line) => JSON.parse(line) as Record<string, unknown>),
  );
}

describe('createErrorReporter', () => {
  it('does nothing without a DSN', async () => {
    const reporter = createErrorReporter({ dsn: undefined, service: 'api', environment: 'test' });
    expect(reporter.enabled).toBe(false);
    expect(() => reporter.capture(new Error('boom'))).not.toThrow();
    await expect(reporter.flush()).resolves.toBe(true);
  });

  it('sends the error with its tags and release, and no personal data', async () => {
    const { sent, transport } = capturing();
    const reporter = createErrorReporter({
      dsn: DSN,
      service: 'api',
      environment: 'production',
      release: 'abc1234',
      transport,
    });
    const err = new Error(
      'Could not email ana.cruz@example.com at +63 917 123 4567 with token ' + 'x'.repeat(40),
      { cause: new Error('upstream said bob@example.org') },
    );
    reporter.capture(err, {
      route: '/api/v1/bookings?email=ana.cruz@example.com',
      method: 'POST',
      requestId: '5f37242e-a060-4fba-9fc6-0b974d1d2d3b',
    });
    await reporter.flush();

    const [event] = events(sent);
    expect(event).toBeDefined();
    const text = JSON.stringify(event);
    expect(text).not.toMatch(/ana\.cruz|bob@|917 123|x{40}/);
    expect(text).toContain('[email]');
    expect(event?.['release']).toBe('abc1234');
    expect(event?.['environment']).toBe('production');
    expect(event?.['tags']).toEqual({
      service: 'api',
      route: '/api/v1/bookings?[query]',
      method: 'POST',
      requestId: '5f37242e-a060-4fba-9fc6-0b974d1d2d3b',
    });
    for (const key of ['request', 'user', 'extra', 'breadcrumbs', 'server_name', 'modules']) {
      expect(event).not.toHaveProperty(key);
    }
    const values = (event?.['exception'] as { values: { type: string; value: string }[] }).values;
    expect(values.map((value) => value.type)).toEqual(['Error', 'Error']);
    expect(values.at(-1)?.value).toContain('Could not email [email] at [number]');
  });

  it('keeps only the class and code of a Prisma error', async () => {
    const { sent, transport } = capturing();
    const reporter = createErrorReporter({
      dsn: DSN,
      service: 'web',
      environment: 'test',
      transport,
    });
    const err = Object.assign(new Error('Invalid invocation: { email: "ana@example.com" }'), {
      name: 'PrismaClientKnownRequestError',
      code: 'P2002',
      clientVersion: '7.10.1',
    });
    reporter.capture(err);
    await reporter.flush();

    const [event] = events(sent);
    const values = (event?.['exception'] as { values: { value: string }[] }).values;
    expect(values.at(-1)?.value).toBe('PrismaClientKnownRequestError P2002');
    expect(JSON.stringify(event)).not.toContain('Invalid invocation');
  });
});

describe('message', () => {
  it('sends the text and tags only', async () => {
    const { sent, transport } = capturing();
    const reporter = createErrorReporter({
      dsn: DSN,
      service: 'api',
      environment: 'test',
      transport,
    });
    reporter.message('Hold sweep failed for ana@example.com', { event: 'hold.sweep_failed' });
    await reporter.flush();

    const event = sent
      .flatMap((envelope) => envelope.split('\n'))
      .filter((line) => line.includes('"message"'))
      .map((line) => JSON.parse(line) as Record<string, unknown>)[0];
    expect(event?.['message']).toBe('Hold sweep failed for [email]');
    expect(event?.['level']).toBe('error');
    expect(event?.['tags']).toEqual({ service: 'api', event: 'hold.sweep_failed' });
    expect(event).not.toHaveProperty('exception');
  });
});

describe('scrubText', () => {
  it('masks emails, phone numbers, tokens and queries, and keeps record ids as :id', () => {
    expect(
      scrubText(
        '/api/v1/organizations/01a28846-46ce-75d2-ac01-3366bb358c05/bookings?token=abc failed',
      ),
    ).toBe('/api/v1/organizations/:id/bookings?[query] failed');
    expect(scrubText('call 09171234567')).toBe('call [number]');
    expect(scrubText('key sk_live_' + 'a'.repeat(32))).toBe('key [token]');
    expect(scrubText('a'.repeat(600)).length).toBeLessThanOrEqual(501);
  });
});
