import { GatewayError } from '@agova/payments';
import { connectGatewayRequestSchema, type GatewayResponse } from '@agova/validation';
import type { EmailSender } from '@agova/notifications';
import { Router, type Request } from 'express';
import { getSession } from '../auth/session';
import { handle, parseBody } from '../http';
import { getMembership } from '../organizations/membership';
import { deliverEmails } from '../outbox/outbox';
import { FixedWindowLimiter, refuseIfLimited } from '../public/rate-limit';
import {
  connectGateway,
  disconnectGateway,
  GATEWAY_CONNECTS_PER_HOUR,
  getGateway,
  type GatewayDeps,
} from './gateway';

/** What may be logged about a failure: never a message, which could quote a key. */
function errorFields(err: unknown) {
  if (err instanceof GatewayError) {
    return {
      errorName: err.name,
      kind: err.kind,
      status: err.status,
      providerCode: err.providerCode,
    };
  }
  return { errorName: err instanceof Error ? err.name : typeof err };
}

/**
 * /api/v1/organizations/:organizationId/payment-gateway (ADR-0005 part 2). Mounted after the
 * membership check and `gateway:manage`, so only the organization's owner reaches it.
 */
export function gatewayRouter(
  deps: Omit<GatewayDeps, 'onCleanupError'> & { sender: EmailSender },
): Router {
  const router = Router();
  const connects = new FixedWindowLimiter({
    max: GATEWAY_CONNECTS_PER_HOUR,
    windowMs: 60 * 60 * 1000,
  });

  const withLog = (req: Request): GatewayDeps => ({
    ...deps,
    onCleanupError: (step, err) =>
      req.log.warn(
        { event: 'gateway.cleanup_failed', step, ...errorFields(err) },
        'Payment gateway cleanup failed',
      ),
  });

  /**
   * After the answer: the change's saved emails, sent now and retried by the outbox for 24 hours.
   * None saved means no owner or admin has a verified address: nobody is warned.
   */
  function sendChangeEmails(req: Request, organizationId: string, emailIds: string[]) {
    if (emailIds.length === 0) {
      req.log.error(
        { event: 'gateway.notification_failed', organizationId, error: 'no recipients' },
        'Payment account change not emailed: no verified owner or admin',
      );
      return;
    }
    void deliverEmails({ db: deps.db, sender: deps.sender, log: req.log }, emailIds);
  }

  router.get(
    '/',
    handle(async (_req, res) => {
      const body: GatewayResponse = await getGateway(
        deps,
        getMembership(res).organization.id,
        getSession(res).user.id,
      );
      res.json(body);
    }),
  );

  router.put(
    '/',
    handle(async (req, res) => {
      const { user, session } = getSession(res);
      if (refuseIfLimited(connects, `user:${user.id}`, req, res, 'Gateway connect rate-limited')) {
        return;
      }
      const input = parseBody(connectGatewayRequestSchema, req, res);
      if (!input) return;
      const organization = getMembership(res).organization;
      const organizationId = organization.id;
      try {
        const { response, webhookId, change, emailIds } = await connectGateway(
          withLog(req),
          organizationId,
          { id: user.id, name: user.name },
          input,
          session.createdAt,
        );
        req.log.info(
          {
            event: change.action === 'REPLACED' ? 'gateway.replaced' : 'gateway.connected',
            organizationId,
            provider: 'PAYMONGO',
            mode: response.gateway?.mode,
            webhookId,
          },
          'Payment gateway connected',
        );
        res.json(response);
        sendChangeEmails(req, organizationId, emailIds);
      } catch (err) {
        req.log.warn(
          { event: 'gateway.connect_failed', organizationId, ...errorFields(err) },
          'Payment gateway not connected',
        );
        throw err;
      }
    }),
  );

  router.delete(
    '/',
    handle(async (req, res) => {
      const organization = getMembership(res).organization;
      const { user, session } = getSession(res);
      const result = await disconnectGateway(
        withLog(req),
        organization.id,
        { id: user.id, name: user.name },
        session.createdAt,
      );
      if (result.disconnected) {
        req.log.info(
          { event: 'gateway.disconnected', organizationId: organization.id },
          'Payment gateway disconnected',
        );
      }
      res.status(204).end();
      if (result.disconnected) sendChangeEmails(req, organization.id, result.emailIds);
    }),
  );

  return router;
}
