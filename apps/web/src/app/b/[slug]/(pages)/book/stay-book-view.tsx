import { refundTermsText } from '@agova/booking';
import {
  minuteToTimeInput,
  nightsBetween,
  SCHEDULE_AHEAD_MAX_DAYS,
  type PublicCatalogResponse,
} from '@agova/validation';
import { Notice } from '@/components/notice';
import { addDays, formatLocalDate, todayIn } from '@/lib/departures';
import { GUEST_FORM_STEP, guestBookingSteps } from '@/lib/guest-booking';
import { getPublicStayNights } from '@/lib/public';
import { publicBase, type PublicChannel } from '@/lib/public-paths';
import {
  dayParts,
  isCompleteStay,
  nightInTheWay,
  readStayPick,
  stayPickQuery,
  tooManyGuests,
} from '@/lib/public-stay';
import { nightsLabel, stayPartyLabel, staySpan } from '@/lib/stay-booking';
import { cn } from '@/lib/utils';
import { BackLink } from '../../back-link';
import { publicContext } from '../../data';
import { notBookableMessage } from '../../price-list';
import { BeforeYouBook } from './before-you-book';
import { BookingSteps } from './booking-steps';
import { GuestStayForm } from './guest-stay-form';

/**
 * The guest's booking form for a stay (ADR-0022; boards StayBookWebsite and StayBookPhone), with
 * the nights picked on the listing's page. What is free is checked again here, and by the API when
 * the guest books.
 */
export async function StayBookView({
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
  const stay = catalog.accommodation.find((s) => s.id === query['stay']);
  if (!stay) {
    return (
      <div className="grid max-w-3xl gap-6">
        {wide && <BackLink href={home}>Everything to book</BackLink>}
        <Notice tone="info">This place is no longer open for booking.</Notice>
      </div>
    );
  }

  const today = todayIn(organization.timezone);
  const pick = readStayPick(query, stay, today, addDays(today, SCHEDULE_AHEAD_MAX_DAYS));
  const change = `${home}/services/${stay.id}?${stayPickQuery(pick)}`;
  const back = <BackLink href={change}>Change nights or guests</BackLink>;
  const unavailable = (message: string) => (
    <div className="grid max-w-3xl gap-6">
      {back}
      <Notice tone="info">{message}</Notice>
    </div>
  );
  if (!stay.bookableOnline) {
    return unavailable(notBookableMessage({ kind: 'ACCOMMODATION' }, organization.name));
  }
  if (!isCompleteStay(pick)) return unavailable('Choose your nights first.');
  const tooMany = tooManyGuests(stay, pick);
  if (tooMany) return unavailable(tooMany);

  const { apiBaseUrl, forwardedFor } = await publicContext();
  const result = await getPublicStayNights(apiBaseUrl, forwardedFor, slug, stay.id, {
    from: pick.checkIn,
    to: addDays(pick.checkOut, -1),
  });
  if (result.state !== 'ok') {
    return unavailable('We could not load this place right now. Please try again shortly.');
  }
  const states = new Map(result.nights.map((n) => [n.night, n.state]));
  const blocked = nightInTheWay(states, pick);
  if (blocked !== null) {
    return unavailable(
      states.get(blocked) === 'HELD'
        ? 'Someone else is booking these nights right now. Try again in 15 minutes, or choose other nights.'
        : `The night of ${formatLocalDate(blocked)} is taken. Choose other nights.`,
    );
  }

  const nights = nightsBetween(pick.checkIn, pick.checkOut);
  const ends = [
    ['Check in', pick.checkIn, `from ${minuteToTimeInput(stay.checkInMinute)}`],
    ['Check out', pick.checkOut, `by ${minuteToTimeInput(stay.checkOutMinute)}`],
  ] as const;
  return (
    <div className="grid min-w-0 gap-6">
      {back}
      <BookingSteps
        steps={guestBookingSteps(
          stay.depositPercent === null ? 'pay-on-day' : 'deposit',
          staySpan(pick),
          'stay',
        )}
        current={GUEST_FORM_STEP}
        backHref={change}
        compact={!wide}
      />
      <h2 className={cn('text-xl font-semibold tracking-tight break-words', wide && 'lg:text-3xl')}>
        Who is staying?
      </h2>
      <GuestStayForm
        slug={slug}
        businessName={organization.name}
        currency={organization.currency}
        stay={stay}
        pick={pick}
        terms={
          stay.refundDays === null ? null : refundTermsText(pick.checkIn, stay.refundDays, today)
        }
        channel={channel}
        wide={wide}
        summary={
          <div className="grid gap-4 text-sm" data-testid="stay-summary">
            <h3 className="text-lg font-semibold break-words">{stay.name}</h3>
            <div className="grid grid-cols-2 gap-3">
              {ends.map(([label, date, time], i) => (
                <div key={label} className={cn('grid', i === 1 && 'text-right')}>
                  <span className="text-muted-foreground">{label}</span>
                  <span className="text-xl font-semibold">{dayParts(date).day}</span>
                  <span>{dayParts(date).weekday}</span>
                  <span className="text-muted-foreground">{time}</span>
                </div>
              ))}
            </div>
            <p className="border-t pt-3 font-semibold">{nightsLabel(nights)}</p>
            <p className="flex justify-between gap-4">
              <span className="text-muted-foreground">Guests</span>
              <span className="font-medium">{stayPartyLabel(pick)}</span>
            </p>
          </div>
        }
        after={<BeforeYouBook profile={organization.profile} />}
      />
    </div>
  );
}
