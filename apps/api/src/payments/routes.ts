import { GatewayError } from '@agova/payments';
import { connectGatewayRequestSchema, type GatewayResponse } from '@agova/validation';
import { Router, type Request } from 'express';
import { getSession } from '../auth/session';
import { handle, parseBody } from '../http';
import { getMembership } from '../organizations/membership';
import { FixedWindowLimiter, refuseIfLimited } from '../public/rate-limit';
import {
  connectGateway,
  disconnectGateway,
  GATEWAY_CONNECTS_PER_HOUR,
  getGateway,
  type GatewayDeps,
} from './gateway';
import { notifyGatewayChange, type GatewayNotifierDeps } from './notify';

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
  deps: Omit<GatewayDeps, 'onCleanupError'> & Omit<GatewayNotifierDeps, 'db'>,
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
        const { response, webhookId, change } = await connectGateway(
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
        // After the answer; never undoes the change (it never throws).
        void notifyGatewayChange(deps, organization, change, req.log);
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
      if (result.disconnected) void notifyGatewayChange(deps, organization, result.change, req.log);
    }),
  );

  return router;
}
