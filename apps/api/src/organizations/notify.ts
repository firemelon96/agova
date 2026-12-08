import { EmailSendError, type EmailSender } from '@agova/notifications';
import type { Logger } from 'pino';
import { adminChangedEmail } from './emails';
import type { AdminChange } from './members';

export interface AdminChangeNotifierDeps {
  sender: EmailSender;
  /** The web app's origin, for the link to the organization. */
  webOrigin: string;
}

/**
 * Emails an admin whom someone else removed or made staff (owner decision, 2026-12-08), if their
 * address is verified. Best effort, after the change is saved: a failure is logged (the error
 * kind only) and never undoes it. Never throws: it runs after the answer, and an unhandled
 * rejection would stop the API.
 */
export async function notifyAdminChange(
  { sender, webOrigin }: AdminChangeNotifierDeps,
  organization: { id: string; name: string; timezone: string },
  change: AdminChange,
  log: Logger,
): Promise<void> {
  const context = { organizationId: organization.id, action: change.action };
  try {
    if (!change.admin.emailVerified) {
      log.warn(
        { ...context, event: 'membership.admin_not_notified', reason: 'email not verified' },
        'Admin change not emailed: address not verified',
      );
      return;
    }
    await sender.send(
      adminChangedEmail(change.admin.email, change.admin.name, {
        action: change.action,
        organizationName: organization.name,
        byName: change.byName,
        at: change.at,
        timezone: organization.timezone,
        url: new URL(`/o/${organization.id}`, webOrigin).toString(),
      }),
    );
    log.info({ ...context, event: 'membership.admin_notified' }, 'Admin change emailed');
  } catch (err) {
    log.error(
      {
        ...context,
        event: 'membership.admin_notification_failed',
        error:
          err instanceof EmailSendError
            ? err.message
            : err instanceof Error
              ? err.name
              : 'unknown error',
      },
      'Admin change email failed to send',
    );
  }
}
