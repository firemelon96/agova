import { singleLine, type EmailMessage } from '@agova/notifications';

// Emails about a business's own domain (ADR-0017 decision 8).

interface DomainEmail {
  organizationName: string;
  /** The address guests use: the domain, or www in front of it. */
  mainHost: string;
  /** The Domain tab. */
  url: string;
}

const compose = (to: string, subject: string, lines: string[]): EmailMessage => ({
  to,
  subject,
  text: ['Hello,', ...lines].join('\n\n'),
});

/** To the owner: the domain works, for the first time or again. */
export function domainLiveEmail(
  to: string,
  { organizationName, mainHost, url, again }: DomainEmail & { again: boolean },
): EmailMessage {
  const organization = singleLine(organizationName);
  return compose(
    to,
    again ? `${mainHost} is working again` : `${mainHost} is live`,
    again
      ? [
          `${mainHost} points to Kumpas again, and guests of ${organization} can book on it.`,
          'There is nothing to do.',
        ]
      : [
          `Guests can now see and book the trips of ${organization} at https://${mainHost}`,
          'Your booking page on Kumpas keeps working too, so links you already shared are fine.',
          'Keep the records you added at your domain provider, and renew the domain before it expires: without them the address stops working. You can see it, or change its main address, here:\n' +
            url,
        ],
  );
}

/** To the owner and admins: guests can't reach the business on its domain any more. */
export function domainOffEmail(
  to: string,
  { organizationName, mainHost, url, bookingPage }: DomainEmail & { bookingPage: string },
): EmailMessage {
  return compose(to, `${mainHost} stopped working`, [
    `The records of ${mainHost} no longer point to Kumpas, so guests of ${singleLine(organizationName)} can't use that address.`,
    `Your booking page still works. Share this link until the domain is back:\n${bookingPage}`,
    `This happens when a domain expires or its records are changed. The Domain tab shows which record to fix:\n${url}`,
    'Once the records are right the domain comes back by itself, usually within an hour. If you removed them on purpose, remove the domain there too.',
  ]);
}

/** To the Kumpas team: a business proved its domain and waits for the certificate. */
export function domainReadyEmail(
  to: string,
  { organizationName, hostname }: { organizationName: string; hostname: string },
): EmailMessage {
  return compose(to, `Domain ready to set up: ${hostname}`, [
    `The records of ${hostname} are right. It waits for its certificate.`,
    `On the server, in /opt/kumpas:\nsudo ./domain.sh add ${hostname}`,
    'The owner is emailed when it is live. The guide is in deploy/README.md, "Businesses\' own domains".',
    // Last and labelled: the business chose these words, so they must not read as instructions.
    `The business, by the name it typed itself: "${singleLine(organizationName)}"`,
  ]);
}
