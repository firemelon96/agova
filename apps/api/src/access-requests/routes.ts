import { createHash } from 'node:crypto';
import type { EmailSendError, EmailSender } from '@agova/notifications';
import { accessRequestSchema } from '@agova/validation';
import { Router } from 'express';
import { DomainError, handle, parseBody } from '../http';
import { FixedWindowLimiter, limitByIp, refuseIfLimited } from '../public/rate-limit';
import { accessRequestEmail } from './email';

/** Requests per client per hour, refused and failed ones included. */
export const ACCESS_REQUESTS_PER_CLIENT_PER_HOUR = 10;
/** Emails from everyone in a day, so a flood can't use up the emails guests and owners need. */
export const ACCESS_REQUEST_EMAILS_PER_DAY = 40;

export const ACCESS_REQUEST_FAILED_MESSAGE =
  'Your request could not be sent. Please try again in a few minutes.';

/**
 * "Request access" on the marketing site (owner decision, 2026-12-25), mounted at
 * /api/v1/access-requests. No session. The request goes to the Kumpas team by email and is stored
 * nowhere, so a failed email is a failed request: the visitor is told.
 */
export function accessRequestsRouter({
  sender,
  contactEmail,
}: {
  sender: EmailSender;
  /** CONTACT_EMAIL; without it, no request can be sent. */
  contactEmail: string | undefined;
}): Router {
  const router = Router();
  const byClient = new FixedWindowLimiter({
    max: ACCESS_REQUESTS_PER_CLIENT_PER_HOUR,
    windowMs: 60 * 60_000,
  });
  const everyone = new FixedWindowLimiter({
    max: ACCESS_REQUEST_EMAILS_PER_DAY,
    windowMs: 24 * 60 * 60_000,
  });

  router.post(
    '/',
    limitByIp(byClient),
    handle(async (req, res) => {
      const request = parseBody(accessRequestSchema, req, res);
      if (!request) return;
      if (!contactEmail) throw new DomainError('UNAVAILABLE', ACCESS_REQUEST_FAILED_MESSAGE);
      if (refuseIfLimited(everyone, 'all', req, res, 'Access requests limited for everyone')) {
        return;
      }
      // The same details sent again within a day (a double click, a retry after a lost answer)
      // are one email.
      const digest = createHash('sha256').update(JSON.stringify(request)).digest('hex');
      try {
        await sender.send(accessRequestEmail(contactEmail, request), {
          idempotencyKey: `access-request:${digest}`,
        });
      } catch (err) {
        // Its message carries only the provider's status, never the person's details.
        req.log.error(
          { event: 'access_request.failed', status: (err as EmailSendError).status },
          'Access request email failed',
        );
        throw new DomainError('UNAVAILABLE', ACCESS_REQUEST_FAILED_MESSAGE);
      }
      res.status(201).json({ sent: true });
    }),
  );
  return router;
}
