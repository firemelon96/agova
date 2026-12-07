import type { Request, Response } from 'express';
import type { z } from 'zod';
import { sendError } from './errors';

export type DomainErrorCode =
  | 'BAD_REQUEST'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'REAUTH_REQUIRED'
  | 'UNAVAILABLE';

/** An expected refusal from a domain module; `handle` turns it into the standard error envelope. */
export class DomainError extends Error {
  constructor(
    public readonly code: DomainErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

const STATUS: Record<DomainErrorCode, number> = {
  BAD_REQUEST: 400,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  REAUTH_REQUIRED: 403,
  UNAVAILABLE: 503,
};

/** Runs a handler and maps DomainError to its status; anything else goes to the error handler. */
export function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof DomainError) {
        sendError(res, STATUS[err.code], err.code, err.message);
        return;
      }
      throw err;
    }
  };
}

/** Parses the body with a shared schema; on failure answers 400 with the first message. */
export function parseBody<T extends z.ZodType>(
  schema: T,
  req: Request,
  res: Response,
): z.infer<T> | null {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    sendError(res, 400, 'BAD_REQUEST', parsed.error.issues[0]?.message ?? 'Invalid request');
    return null;
  }
  return parsed.data;
}

/** An id from the path; a malformed one is simply not found, like an unknown one. */
export function pathId(
  schema: z.ZodType<string>,
  name: string,
  notFound: string,
  req: Request,
  res: Response,
): string | null {
  const parsed = schema.safeParse(req.params[name]);
  if (!parsed.success) {
    sendError(res, 404, 'NOT_FOUND', notFound);
    return null;
  }
  return parsed.data;
}
