import type { ErrorCode, ErrorResponse } from '@agova/validation';
import type { ErrorReporter } from '@agova/error-reporting';
import type { ErrorRequestHandler, RequestHandler, Response } from 'express';
import { REPORTED } from './logger';
import { redactUrl } from './redact';

/** The standard error envelope, with the request's id. */
export function errorBody(res: Response, code: ErrorCode, message: string): ErrorResponse {
  const requestId = res.getHeader('x-request-id');
  return { error: { code, message, ...(typeof requestId === 'string' ? { requestId } : {}) } };
}

export function sendError(res: Response, status: number, code: ErrorCode, message: string): void {
  res.status(status).json(errorBody(res, code, message));
}

export const notFoundHandler: RequestHandler = (_req, res) => {
  sendError(res, 404, 'NOT_FOUND', 'Route not found');
};

/** Errors raised by Express/body-parser carry an HTTP status and an optional `type`. */
function httpStatusOf(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null && 'status' in err) {
    const { status } = err;
    if (typeof status === 'number' && status >= 400 && status < 600) {
      return status;
    }
  }
  return undefined;
}

function stringsOnly(value: unknown): string | string[] | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) return value;
  return undefined;
}

/**
 * What to log of an error. Prisma's messages can quote the data of the request or the failing
 * row (a guest's name, phone or notes), so for its errors only the kind, the code, the model and
 * the constraint are kept, with the stack frames but not the message.
 */
export function loggableError(err: unknown): unknown {
  if (typeof err !== 'object' || err === null || !('clientVersion' in err)) return err;
  const { name, code, meta, stack } = err as Record<string, unknown>;
  const details =
    typeof meta === 'object' && meta !== null ? (meta as Record<string, unknown>) : {};
  const constraint = details['constraint'];
  const kept: Record<string, unknown> = {
    type: typeof name === 'string' ? name : 'PrismaError',
  };
  if (typeof code === 'string') kept['code'] = code;
  for (const key of ['modelName', 'target', 'field_name']) {
    const value = stringsOnly(details[key]);
    if (value !== undefined) kept[key] = value;
  }
  const fields =
    typeof constraint === 'object' && constraint !== null
      ? stringsOnly((constraint as Record<string, unknown>)['fields'])
      : stringsOnly(constraint);
  if (fields !== undefined) kept['constraint'] = fields;
  if (typeof stack === 'string') {
    kept['stack'] = stack
      .split('\n')
      .filter((frame) => frame.startsWith('    at '))
      .join('\n');
  }
  return kept;
}

/**
 * Final error handler: logs the error and returns the standard envelope. Stack traces and
 * internal messages are never sent to the client.
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const status = httpStatusOf(err) ?? 500;

  if (status >= 500) {
    req.log.error({ err: loggableError(err), [REPORTED]: true }, 'Unhandled error');
    sendError(res, 500, 'INTERNAL_ERROR', 'An unexpected error occurred');
    return;
  }

  req.log.warn({ err: loggableError(err) }, 'Request error');
  if (status === 413) {
    sendError(res, 413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
    return;
  }
  sendError(res, 400, 'BAD_REQUEST', 'The request could not be processed');
};

/** errorHandler, also reporting each 500 to Sentry with its request's id, method and path. */
export function createErrorHandler(reporter: ErrorReporter): ErrorRequestHandler {
  return (err, req, res, next) => {
    if ((httpStatusOf(err) ?? 500) >= 500) {
      // The path as the request log shows it, token segments hidden, without the query string.
      // The reporter also turns ids into :id.
      reporter.capture(err, {
        requestId: typeof req.id === 'string' ? req.id : undefined,
        method: req.method,
        path: redactUrl(req.originalUrl).split('?')[0],
      });
    }
    errorHandler(err, req, res, next);
  };
}
