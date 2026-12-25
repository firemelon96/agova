import { composeEmail, singleLine, type EmailMessage } from '@agova/notifications';
import { ACCESS_REQUEST_OFFERS, type AccessRequest } from '@agova/validation';

/** Tells the Kumpas team of a business asking for access. Replies go to the person who asked. */
export function accessRequestEmail(to: string, request: AccessRequest): EmailMessage {
  return {
    ...composeEmail({
      to,
      subject: `Access request: ${singleLine(request.businessName)}`,
      blocks: [
        {
          kind: 'paragraph',
          text: `${singleLine(request.fullName)} asked for a Kumpas account for ${singleLine(request.businessName)}.`,
        },
        {
          kind: 'details',
          rows: [
            ['Plan', request.plan === 'WEBSITE' ? 'Website' : 'Booking page and widget'],
            ['Owner', singleLine(request.fullName)],
            ['Mobile', request.phone],
            ['Sign-in email', request.email],
            ['Business', singleLine(request.businessName)],
            ['Booking page link', `/b/${request.slug}`],
            ['Town or city', singleLine(request.town)],
            ['Website or Facebook', singleLine(request.website) || 'Not given'],
            [
              'Offers',
              request.offers.map((o) => ACCESS_REQUEST_OFFERS[o]).join(', ') || 'Not given',
            ],
            ['PayMongo account', request.paymongo === 'YES' ? 'Yes' : 'Not yet'],
          ],
        },
        {
          kind: 'paragraph',
          text: 'They agreed that Kumpas may use these details to set up the account and contact them. Nothing is saved in Kumpas: this email is the only copy. Reply to it to reach them.',
        },
      ],
    }),
    replyTo: request.email,
  };
}
