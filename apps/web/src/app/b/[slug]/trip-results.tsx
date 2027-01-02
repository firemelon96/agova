'use client';

import type { TourActivity } from '@agova/validation';
import { Map } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ActivityIcon } from '@/components/activity-icon';
import { Notice } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { activityFilters, activityLabel } from '@/lib/activities';
import { isResizable } from '@/lib/photos';
import { longDay, seeToursText, shortDay } from '@/lib/website-home';
import { formatMoney, formatTourDuration, tourTypeLabel, tripCardPrice } from '@/lib/services';
import { cn } from '@/lib/utils';
import { ActivityButtons } from './trip-filter';
import { notBookableMessage } from './price-list';
import { useTripSearch, type TripResult } from './trip-search-provider';

/**
 * The business's trips on the day chosen, those with room for the group first, with the whole
 * group's price (board "Business website home, built to be found"). Names and "from" prices come
 * with the page, for search engines and slow connections; only the seats load after.
 */
export function TripResults({
  base,
  currency,
  businessName,
  mediaOrigin,
  headingClassName,
}: {
  /** The business's base path (guestBase). */
  base: string;
  currency: string;
  businessName: string;
  /** The bucket's public origin, whose photos Next.js may resize (ADR-0018). */
  mediaOrigin: string | undefined;
  headingClassName: string;
}) {
  const { day, adults, pickDay, results, freeCount, failed, retry } = useTripSearch();
  const [activity, setActivity] = useState<TourActivity | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = results.filter(({ trip }) => activity === null || trip.activity === activity);
  const group = `${adults} ${adults === 1 ? 'adult' : 'adults'}`;
  return (
    <section aria-labelledby="trips-heading">
      <h2
        id="trips-heading"
        ref={heading}
        tabIndex={-1}
        className={cn(headingClassName, 'outline-none')}
      >
        Tours on {longDay(day)}
      </h2>
      <p role="status" className="mt-2 mb-5 text-slate-700">
        {failed
          ? 'Every tour is listed, without its seats.'
          : freeCount === null
            ? 'Checking the seats…'
            : `${freeCount === 0 ? 'Nothing free' : `${freeCount} ${freeCount === 1 ? 'tour' : 'tours'} free`} for ${group}. Prices are for your whole group.`}
      </p>
      {failed && (
        <div className="mb-5">
          <Notice tone="error">
            We could not check the seats right now.{' '}
            <button type="button" className="font-medium underline" onClick={retry}>
              Try again
            </button>
          </Notice>
        </div>
      )}
      <ActivityButtons
        activities={activityFilters(results.map(({ trip }) => trip))}
        chosen={activity}
        onChoose={setActivity}
        className="mb-5"
      />
      <ul className="border-b border-slate-300">
        {shown.map((result) => (
          <Row
            key={result.trip.id}
            result={result}
            href={`${base}/services/${result.trip.id}`}
            day={day}
            adults={adults}
            group={group}
            currency={currency}
            businessName={businessName}
            mediaOrigin={mediaOrigin}
            onTry={(next) => {
              pickDay(next);
              // The button pressed goes away; the heading says the new day.
              heading.current?.focus({ preventScroll: true });
            }}
          />
        ))}
      </ul>
    </section>
  );
}

function Row({
  result: { trip, onDay, next },
  href,
  day,
  adults,
  group,
  currency,
  businessName,
  mediaOrigin,
  onTry,
}: {
  result: TripResult;
  href: string;
  day: string;
  adults: number;
  group: string;
  currency: string;
  businessName: string;
  mediaOrigin: string | undefined;
  onTry: (day: string) => void;
}) {
  const photo = trip.photos[0];
  const from = tripCardPrice(trip, currency);
  const total = onDay?.total ?? null;
  const dates = `${href}?${new URLSearchParams({ adults: String(adults) })}#availability`;
  const action = 'h-12 w-full rounded-[10px] text-base font-semibold';
  return (
    <li
      className="flex flex-col gap-3.5 border-t border-slate-300 py-[22px] md:flex-row md:items-center md:gap-7"
      data-testid="trip-card"
    >
      <div className="relative grid h-44 w-full shrink-0 place-items-center overflow-hidden rounded-[14px] bg-[var(--site-tint)] text-primary md:h-[168px] md:w-[232px]">
        {photo ? (
          <Image
            src={photo.url}
            // Decorative: the trip's name is the heading beside it.
            alt=""
            fill
            sizes="(min-width: 768px) 232px, 100vw"
            unoptimized={!isResizable(photo.url, mediaOrigin)}
            className="object-cover"
          />
        ) : trip.activity ? (
          <ActivityIcon activity={trip.activity} className="size-[72px] stroke-[1.4]" />
        ) : (
          <Map aria-hidden className="size-[72px] stroke-[1.4]" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold text-primary">
          {trip.activity ? activityLabel(trip.activity) : tourTypeLabel(trip.tourType)},{' '}
          {formatTourDuration(trip)}
        </p>
        <h3 className="mt-0.5 flex flex-wrap items-center gap-2 text-[22px] leading-7 font-bold tracking-[-0.02em] break-words">
          <Link href={href} className="min-w-0 hover:underline">
            {trip.name}
          </Link>
          {trip.featured && <Badge variant="secondary">Featured</Badge>}
          {trip.confirmationMode === 'ON_REQUEST' && <Badge variant="secondary">On request</Badge>}
        </h3>
        {trip.description && (
          <p className="mt-1 line-clamp-2 break-words text-slate-700">{trip.description}</p>
        )}
        {trip.keyFacts.length > 0 && (
          // The first two; the trip's page has them all.
          <p className="mt-1 text-[15px] font-medium break-words">
            {trip.keyFacts.slice(0, 2).join(' · ')}
          </p>
        )}
        {trip.bookableOnline ? (
          // Its height is kept while the seats load, so the page does not jump.
          <div className="mt-2.5 min-h-[62px]">
            {onDay && (
              <>
                {onDay.starts.length > 0 && (
                  <ul aria-label="Times and seats" className="mb-2 flex flex-wrap gap-1.5">
                    {onDay.starts.map((start) => (
                      <li
                        key={start.key}
                        className={cn(
                          'rounded-[7px] px-2.5 py-1 text-sm font-medium tabular-nums',
                          start.fits ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800',
                        )}
                      >
                        {start.label}
                      </li>
                    ))}
                  </ul>
                )}
                <p className={cn('font-semibold', onDay.free ? 'text-green-800' : 'text-red-700')}>
                  {onDay.says}
                </p>
              </>
            )}
          </div>
        ) : (
          <p className="mt-2.5">{notBookableMessage(trip, businessName)}</p>
        )}
      </div>
      <div className="shrink-0 md:w-[212px] md:text-right">
        {total ? (
          <p className="mb-2.5">
            <b className="block text-[26px] leading-8 font-bold tracking-[-0.02em] tabular-nums">
              {formatMoney(total.amount, currency)}
            </b>
            <span className="text-[15px] text-slate-600">
              {group}
              {total.feesOnDay && ', with fees paid on the day'}
            </span>
          </p>
        ) : (
          from && (
            <p className="mb-2.5 text-slate-600">
              <b className="block text-[26px] leading-8 font-bold tracking-[-0.02em] tabular-nums">
                {from.amount}
              </b>
              <span className="text-[15px]">{from.unit}</span>
            </p>
          )
        )}
        {onDay?.free ? (
          <Button asChild className={action}>
            <Link
              href={`${href}?${new URLSearchParams({ date: day, adults: String(adults) })}#availability`}
              aria-label={`Choose: ${trip.name}, ${shortDay(day)}`}
            >
              Choose
            </Link>
          </Button>
        ) : next ? (
          <Button
            type="button"
            variant="outline"
            className={cn(action, 'border-slate-500')}
            aria-label={`Try ${shortDay(next)}: ${trip.name}`}
            onClick={() => onTry(next)}
          >
            Try {shortDay(next)}
          </Button>
        ) : trip.bookableOnline ? (
          <Button asChild variant="outline" className={cn(action, 'border-slate-500')}>
            <Link href={dates} aria-label={`See dates: ${trip.name}`}>
              See dates
            </Link>
          </Button>
        ) : null}
      </div>
    </li>
  );
}

/**
 * The day and group at the foot of phones, once the search has scrolled away: the page's only bar.
 */
export function TripSearchBar() {
  const { card, day, adults, freeCount } = useTripSearch();
  const [passed, setPassed] = useState(false);
  useEffect(() => {
    if (!card.current) return;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries.at(-1);
      if (entry) setPassed(!entry.isIntersecting && entry.boundingClientRect.top < 0);
    });
    observer.observe(card.current);
    return () => observer.disconnect();
  }, [card]);
  if (!passed) return null;
  return (
    <div
      className="sticky bottom-0 z-20 flex items-center justify-between gap-3 border-t border-slate-300 bg-white px-4 py-2.5 sm:px-6 lg:hidden"
      data-testid="trip-search-bar"
    >
      <p>
        <b className="block font-semibold">
          {shortDay(day)}, {adults} {adults === 1 ? 'adult' : 'adults'}
        </b>
        <a href="#dates" className="inline-block min-h-6 text-[15px] text-primary underline">
          Change
        </a>
      </p>
      <Button asChild className="h-[52px] rounded-xl px-5 text-base font-semibold">
        <a href="#trips">{seeToursText(freeCount, day)}</a>
      </Button>
    </div>
  );
}
