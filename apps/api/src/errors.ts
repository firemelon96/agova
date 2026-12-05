import type { ErrorCode, ErrorResponse } from '@agova/validation';
import type { ErrorRequestHandler, RequestHandler, Response } from 'express';

export function sendError(res: Response, status: number, code: ErrorCode, message: string): void {
  const requestId = res.getHeader('x-request-id');
  const body: ErrorResponse = {
    error: { code, message, ...(typeof requestId === 'string' ? { requestId } : {}) },
  };
  res.status(status).json(body);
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

/**
 * Final error handler: logs the error and returns the standard envelope. Stack traces and
 * internal messages are never sent to the client.
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const status = httpStatusOf(err) ?? 500;

  if (status >= 500) {
    req.log.error({ err }, 'Unhandled error');
    sendError(res, 500, 'INTERNAL_ERROR', 'An unexpected error occurred');
    return;
  }

  req.log.warn({ err }, 'Request error');
  if (status === 413) {
    sendError(res, 413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
    return;
  }
  sendError(res, 400, 'BAD_REQUEST', 'The request could not be processed');
};
