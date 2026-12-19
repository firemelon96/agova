import type { ErrorReporter, ErrorTags } from '@agova/error-reporting';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createErrorHandler } from '../../src/errors';

function appReportingTo(reporter: ErrorReporter) {
  const app = express();
  app.use((req, _res, next) => {
    // errorHandler logs through pino-http's req.log, and pino-http sets req.id.
    Object.assign(req, { id: 'req-1', log: { warn() {}, error() {} } });
    next();
  });
  app.get('/api/v1/organizations/:id/bookings', () => {
    throw new Error('database down');
  });
  app.get('/bad', () => {
    throw Object.assign(new Error('bad json'), { status: 400 });
  });
  app.use(createErrorHandler(reporter));
  return app;
}

function recorder() {
  const captured: { err: unknown; tags: ErrorTags | undefined }[] = [];
  const reporter: ErrorReporter = {
    enabled: true,
    capture: (err, tags) => captured.push({ err, tags }),
    message: () => undefined,
    flush: () => Promise.resolve(true),
  };
  return { captured, reporter };
}

describe('createErrorHandler', () => {
  it('reports a 500 with its request id, method and path, without the query', async () => {
    const { captured, reporter } = recorder();
    const res = await request(appReportingTo(reporter)).get(
      '/api/v1/organizations/01a28846-46ce-75d2-ac01-3366bb358c05/bookings?email=ana@example.com',
    );
    expect(res.status).toBe(500);
    expect(captured).toHaveLength(1);
    expect((captured[0]?.err as Error).message).toBe('database down');
    expect(captured[0]?.tags).toEqual({
      requestId: 'req-1',
      method: 'GET',
      path: '/api/v1/organizations/01a28846-46ce-75d2-ac01-3366bb358c05/bookings',
    });
  });

  it('does not report a client error', async () => {
    const { captured, reporter } = recorder();
    expect((await request(appReportingTo(reporter)).get('/bad')).status).toBe(400);
    expect(captured).toEqual([]);
  });
});
