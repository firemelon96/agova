import { SCHEDULE_AHEAD_MAX_DAYS, type PublicCatalogResponse } from '@agova/validation';
import { Notice } from '@/components/notice';
import { addDays, formatLocalDate, todayIn } from '@/lib/departures';
import { GUEST_FORM_STEP, guestBookingSteps } from '@/lib/guest-booking';
import { getPublicRentalAvailability } from '@/lib/public';
import { publicBase, type PublicChannel } from '@/lib/public-paths';
import { isComplete, onlineFreeLine, pickQuery, readPick } from '@/lib/public-rental';
import { guestsLabel, lengthLabel } from '@/lib/rental-booking';
import { cn } from '@/lib/utils';
import { BackLink } from '../../back-link';
import { publicContext } from '../../data';
import { notBookableMessage } from '../../price-list';
import { BeforeYouBook } from './before-you-book';
import { BookingSteps } from './booking-steps';
import { GuestRentalForm } from './guest-rental-form';

/**
 * The guest's booking form for a rental (ADR-0021; RentalBook board), with what was picked on the
 * rental's page. What is free is checked again here, and by the API when the guest books.
 */
export async function RentalBookView({
  slug,
  catalog,
  query,
  channel,
}: {
  slug: string;
  catalog: PublicCatalogResponse;
  query: Record<string, string | string[] | undefined>;
  channel: PublicChannel;
}) {
  const { organization } = catalog;
  const home = publicBase(slug, channel);
  const wide = channel === 'page';
  const rental = catalog.rentals.find((r) => r.id === query['rental']);
  if (!rental) {
    return (
      <div className="grid max-w-3xl gap-6">
        {wide && <BackLink href={home}>Everything to book</BackLink>}
        <Notice tone="info">This rental is no longer open for booking.</Notice>
      </div>
    );
  }

  const today = todayIn(organization.timezone);
  const pick = readPick(query, rental, today, addDays(today, SCHEDULE_AHEAD_MAX_DAYS));
  const change = `${home}/services/${rental.id}?${pickQuery(pick)}`;
  const back = <BackLink href={change}>Change dates or how many</BackLink>;
  const unavailable = (message: string) => (
    <div className="grid max-w-3xl gap-6">
      {back}
      <Notice tone="info">{message}</Notice>
    </div>
  );
  if (!rental.bookableOnline) {
    return unavailable(notBookableMessage({ kind: 'RENTAL' }, organization.name));
  }
  if (!isComplete(pick)) return unavailable('Pick a pick-up date and time first.');

  const { apiBaseUrl, forwardedFor } = await publicContext();
  const result = await getPublicRentalAvailability(apiBaseUrl, forwardedFor, slug, rental.id, {
    date: pick.date,
    startTime: pick.startTime,
    unit: pick.unit,
    length: pick.length,
  });
  if (result.state === 'refused') return unavailable(result.message);
  if (result.state !== 'ok') {
    return unavailable('We could not load this rental right now. Please try again shortly.');
  }
  const { availability } = result;
  const free = onlineFreeLine(availability, pick.count, organization.name);
  if (!free.fits) return unavailable(free.text);

  const kind = rental.depositPercent === null ? 'pay-on-day' : 'deposit';
  const rows = [
    ['Item', `${rental.name} × ${pick.count}`],
    ['Pick-up', `${formatLocalDate(pick.date)}, ${pick.startTime}`],
    [
      'Return',
      `${formatLocalDate(availability.returnDate)}, ${availability.returnTime} (${lengthLabel(pick.unit, pick.length)})`,
    ],
    ['Where', rental.place],
    ['Guests', guestsLabel(pick.guests)],
  ] as const;

  return (
    <div className="grid min-w-0 gap-6">
      {back}
      <BookingSteps
        steps={guestBookingSteps(
          kind,
          `${formatLocalDate(pick.date)} · ${pick.startTime}`,
          'rental',
        )}
        current={GUEST_FORM_STEP}
        backHref={change}
        compact={!wide}
      />
      <section aria-labelledby="book-heading" className="grid gap-1">
        <h2
          id="book-heading"
          className={cn('text-xl font-semibold tracking-tight break-words', wide && 'lg:text-3xl')}
        >
          Book {rental.name}
        </h2>
        <p className="text-sm text-muted-foreground">
          {kind === 'deposit'
            ? 'Tell us who is renting, then pay the deposit to confirm.'
            : `Tell us who is renting, then book. You pay ${organization.name} on the day.`}
        </p>
      </section>
      <GuestRentalForm
        slug={slug}
        businessName={organization.name}
        currency={organization.currency}
        rental={rental}
        pick={pick}
        channel={channel}
        wide={wide}
        summary={
          <dl className="grid gap-2 text-sm" data-testid="rental-summary">
            {rows.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="min-w-0 text-right font-medium break-words">{value}</dd>
              </div>
            ))}
          </dl>
        }
        after={<BeforeYouBook profile={organization.profile} />}
      />
    </div>
  );
}
