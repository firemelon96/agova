import type { PrismaClient } from '@agova/db';
import { EmailSendError, type EmailSender } from '@agova/notifications';
import type { Logger } from 'pino';
import { gatewayChangeEmail } from './emails';
import type { GatewayChangeRecord } from './gateway';

export interface GatewayNotifierDeps {
  db: PrismaClient;
  sender: EmailSender;
  /** The web app's origin, for the link to the Payments page. */
  webOrigin: string;
}

/**
 * Emails a change of the PayMongo account to the organization's owner and admins with a verified
 * address (owner decision, 2026-12-07; ADR-0005). Best effort, after the change is saved and its
 * record kept: a failure is logged (the error kind only) and never undoes the change. Never
 * throws: it runs after the answer, and an unhandled rejection would stop the API.
 */
export async function notifyGatewayChange(
  { db, sender, webOrigin }: GatewayNotifierDeps,
  organization: { id: string; name: string; timezone: string },
  change: GatewayChangeRecord,
  log: Logger,
): Promise<void> {
  const context = { organizationId: organization.id, action: change.action };
  try {
    const members = await db.membership.findMany({
      where: {
        organizationId: organization.id,
        role: { in: ['OWNER', 'ADMIN'] },
        user: { emailVerified: true },
      },
      select: { user: { select: { email: true } } },
    });
    const recipients = [...new Set(members.map((m) => m.user.email))];
    const url = `${webOrigin}/o/${organization.id}/payments`;
    const results = await Promise.allSettled(
      recipients.map(async (to) =>
        sender.send(
          gatewayChangeEmail(to, {
            organizationName: organization.name,
            timezone: organization.timezone,
            change,
            url,
          }),
        ),
      ),
    );
    const failed = results.filter((r) => r.status === 'rejected');
    if (recipients.length === 0) {
      // Nobody to warn: no owner or admin with a verified address.
      log.error(
        {
          ...context,
          event: 'gateway.notification_failed',
          failed: 0,
          of: 0,
          error: 'no recipients',
        },
        'Payment account change not emailed: no verified owner or admin',
      );
    } else if (failed.length > 0) {
      log.error(
        {
          ...context,
          event: 'gateway.notification_failed',
          failed: failed.length,
          of: results.length,
          error: errorKind(failed[0]!.reason),
        },
        'Payment account change email failed to send',
      );
    } else {
      log.info(
        { ...context, event: 'gateway.notified', recipients: results.length },
        'Payment account change emailed',
      );
    }
  } catch (err) {
    log.error(
      { ...context, event: 'gateway.notification_failed', error: errorKind(err) },
      'Could not email a payment account change',
    );
  }
}

/** EmailSendError messages carry only the provider status; other errors are named, not quoted. */
function errorKind(err: unknown): string {
  if (err instanceof EmailSendError) return err.message;
  return err instanceof Error ? err.name : 'unknown error';
}
