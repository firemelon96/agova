'use client';

import type { ServiceVideo } from '@agova/validation';
import { Pause, Play, X } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { videoLength } from '@/lib/highlight-video';
import { isResizable } from '@/lib/photos';
import { cn } from '@/lib/utils';
import { siteHeading } from './site-heading';

/** What the player says beside the video. */
export interface TripVideoDetails {
  name: string;
  video: ServiceVideo;
  /** "From ₱3,500 per adult", or null when the trip has no price to lead with. */
  price: string | null;
  /** The trip's first key fact, for phones. */
  fact: string | null;
  /** The bucket's public origin, whose pictures Next.js may resize (ADR-0018). */
  mediaOrigin: string | undefined;
}

interface TripVideoProps extends TripVideoDetails {
  /** Where "See dates" goes: another page, or a section of this one ("#availability"), or nowhere. */
  dates: string | null;
}

const roundButton =
  'grid size-11 shrink-0 place-items-center rounded-full bg-slate-900/80 text-white outline-none focus-visible:ring-[3px] focus-visible:ring-white';

const pill =
  'inline-flex min-h-11 items-center gap-2 rounded-full bg-slate-900/80 pr-4 pl-3 text-[15px] font-semibold text-white';

function Poster({
  video,
  mediaOrigin,
  sizes,
  first = false,
}: {
  video: ServiceVideo;
  mediaOrigin: string | undefined;
  sizes: string;
  /** The page's largest picture: fetched at once. */
  first?: boolean;
}) {
  return (
    <Image
      src={video.poster.url}
      // Decorative: the button around it says what it is.
      alt=""
      fill
      sizes={sizes}
      {...(first ? { preload: true, loading: 'eager' as const } : {})}
      unoptimized={!isResizable(video.poster.url, mediaOrigin)}
      className="object-cover"
    />
  );
}

/**
 * The trip's video at full height (ADR-0018 decision 9, boards "The video playing, phone" and
 * "Trip page with activity, facts and video"): over the whole screen on phones, beside the trip's
 * name on wider ones. It loads and plays only once a guest opens it.
 */
function WatchDialog({ trip, children }: { trip: TripVideoProps; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  // Drawn inside the website's frame, not at the end of the page, to keep its colours and font.
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  const section = trip.dates?.startsWith('#') ? trip.dates.slice(1) : null;
  // Set when the player closes to show the dates, so the page goes there and not back to the tile.
  const toDates = useRef(false);
  const seeDates =
    trip.dates === null ? null : section ? (
      <Button
        type="button"
        size="lg"
        className="h-12 w-full border border-white/50 text-base focus-visible:ring-white"
        onClick={() => {
          toDates.current = true;
          setOpen(false);
        }}
      >
        See dates
      </Button>
    ) : (
      <Button
        asChild
        size="lg"
        className="h-12 w-full border border-white/50 text-base focus-visible:ring-white"
      >
        <Link href={trip.dates}>See dates</Link>
      </Button>
    );
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        asChild
        onClick={(e) => setFrame(e.currentTarget.closest<HTMLElement>('[data-own-chrome]'))}
      >
        {children}
      </DialogTrigger>
      <DialogPortal container={frame}>
        <DialogOverlay className="bg-slate-900/90" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          data-testid="trip-video-player"
          className="fixed inset-0 z-50 text-white outline-none sm:flex sm:items-center sm:justify-center sm:gap-10 sm:p-6"
          onCloseAutoFocus={(event) => {
            if (!toDates.current || !section) return;
            toDates.current = false;
            event.preventDefault();
            const target = document.getElementById(section);
            target?.focus({ preventScroll: true });
            target?.scrollIntoView();
          }}
        >
          <Player video={trip.video} name={trip.name} />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 grid gap-3.5 bg-linear-to-t from-slate-950 via-slate-950/75 to-transparent px-4 pt-24 pb-6 sm:pointer-events-auto sm:static sm:w-72 sm:min-w-0 sm:gap-4 sm:bg-none sm:p-0">
            <div className="grid min-w-0 gap-1 sm:gap-4">
              <DialogTitle
                className={`${siteHeading} line-clamp-3 text-2xl leading-tight break-words sm:line-clamp-5 sm:text-3xl`}
              >
                {trip.name}
              </DialogTitle>
              <p>
                {trip.price}
                {trip.fact && (
                  <span className="sm:hidden">
                    {trip.price && '. '}
                    {trip.fact}
                  </span>
                )}
              </p>
            </div>
            <div className="pointer-events-auto grid gap-4">
              {seeDates}
              <DialogClose asChild>
                <Button
                  type="button"
                  size="lg"
                  variant="outline"
                  className="hidden h-12 w-full border-white bg-transparent text-base text-white hover:bg-white/10 hover:text-white focus-visible:ring-white sm:inline-flex"
                >
                  Close
                </Button>
              </DialogClose>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}

/** The video itself with its progress, a pause button and, on phones, a close button. */
function Player({ video, name }: { video: ServiceVideo; name: string }) {
  const element = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const length = video.durationMs / 1000;

  function toggle() {
    const player = element.current;
    if (!player) return;
    if (player.paused) player.play().catch(() => undefined);
    else player.pause();
  }

  return (
    <div className="relative h-full w-full overflow-hidden bg-slate-950 sm:aspect-[9/16] sm:h-[min(90vh,44rem)] sm:w-auto sm:shrink-0 sm:rounded-2xl">
      <video
        ref={element}
        src={video.url}
        poster={video.poster.url}
        // A guest asked for it, so it starts; there is never sound (ADR-0018 decision 9).
        autoPlay
        muted
        playsInline
        aria-label={`Video of ${name}`}
        className="size-full object-cover"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setSeconds(e.currentTarget.currentTime)}
        onError={() => setFailed(true)}
      />
      <div className="absolute inset-x-4 top-3 grid gap-3">
        <div
          role="progressbar"
          aria-label="Video"
          aria-valuemin={0}
          aria-valuemax={Math.round(length)}
          aria-valuenow={Math.min(Math.round(seconds), Math.round(length))}
          className="h-1 overflow-hidden rounded-full bg-white/40"
        >
          <div
            className="h-full rounded-full bg-white"
            style={{ width: `${Math.min(100, (seconds / length) * 100)}%` }}
          />
        </div>
        <div className="flex justify-between">
          <button
            type="button"
            className={roundButton}
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={toggle}
          >
            {playing ? (
              <Pause aria-hidden className="size-5" />
            ) : (
              <Play aria-hidden className="size-5" />
            )}
          </button>
          <DialogClose className={cn(roundButton, 'sm:hidden')} aria-label="Close">
            <X aria-hidden className="size-5" />
          </DialogClose>
        </div>
        {failed && (
          <p role="alert" className="rounded-lg bg-slate-900/80 p-3 text-sm">
            The video could not be played. Please try again later.
          </p>
        )}
      </div>
    </div>
  );
}

/** The tile on the trip page, beside its photos. */
export function WatchTile({ className, ...trip }: TripVideoProps & { className?: string }) {
  const length = videoLength(trip.video.durationMs);
  return (
    <WatchDialog trip={trip}>
      <button
        type="button"
        aria-label={`Watch the video, ${length}`}
        data-testid="watch-video"
        className={cn(
          'relative min-h-0 overflow-hidden outline-none focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-inset',
          className,
        )}
      >
        <Poster video={trip.video} mediaOrigin={trip.mediaOrigin} sizes="250px" />
        <span className="absolute inset-x-2 bottom-2 flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-white px-2 text-sm font-semibold text-slate-900 sm:inset-x-3 sm:bottom-3">
          <Play aria-hidden className="size-3.5 fill-current" />
          <span>
            Watch<span className="hidden lg:inline">, {length}</span>
          </span>
        </span>
      </button>
    </WatchDialog>
  );
}

// A computer, not a phone or tablet, whose owner has not asked for less movement.
const PLAYS_ALONE =
  '(min-width: 768px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)';

function savesData(): boolean {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  return connection?.saveData === true;
}

function subscribe(onChange: () => void) {
  const query = window.matchMedia(PLAYS_ALONE);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/** Whether the video may play by itself here. Never decided on the server: the still comes first. */
function usePlaysAlone(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(PLAYS_ALONE).matches && !savesData(),
    () => false,
  );
}

/**
 * The featured trip's video (ADR-0017 decision 9). On computers it plays by itself, without
 * sound, while in view. On phones, and for guests who ask for less movement or less data, it is
 * a still that opens the player, and nothing of the video loads before that.
 */
export function FeaturedVideo({ className, ...trip }: TripVideoProps & { className?: string }) {
  const playsAlone = usePlaysAlone();
  // The browser refused to start it, or could not play it: back to the still.
  const [refused, setRefused] = useState(false);
  const length = videoLength(trip.video.durationMs);
  return (
    <div className={cn('relative overflow-hidden', className)} data-testid="website-featured-video">
      {playsAlone && !refused ? (
        <Loop trip={trip} onRefused={() => setRefused(true)} />
      ) : (
        <WatchDialog trip={trip}>
          <button
            type="button"
            aria-label={`Watch the video of ${trip.name}, ${length}`}
            className="absolute inset-0 rounded-2xl outline-none focus-visible:ring-[3px] focus-visible:ring-white focus-visible:ring-inset"
          >
            <Poster
              video={trip.video}
              mediaOrigin={trip.mediaOrigin}
              sizes="(min-width: 1024px) 320px, 250px"
              first
            />
            <span className={cn(pill, 'absolute bottom-3 left-3')}>
              <Play aria-hidden className="size-4 fill-current" />
              Watch, {length}
            </span>
          </button>
        </WatchDialog>
      )}
    </div>
  );
}

function Loop({ trip, onRefused }: { trip: TripVideoProps; onRefused: () => void }) {
  const element = useRef<HTMLVideoElement>(null);
  const [stopped, setStopped] = useState(false);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const player = element.current;
    if (!player) return;
    const observer = new IntersectionObserver(
      (entries) => setInView(entries.at(-1)?.isIntersecting ?? false),
      { threshold: 0.25 },
    );
    observer.observe(player);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const player = element.current;
    if (!player) return;
    if (!inView || stopped) {
      player.pause();
      return;
    }
    player.play().catch((err: unknown) => {
      // Paused again before it had started is not a refusal.
      if (!(err instanceof DOMException && err.name === 'AbortError')) onRefused();
    });
  }, [inView, stopped, onRefused]);

  return (
    <>
      <video
        ref={element}
        src={trip.video.url}
        poster={trip.video.poster.url}
        muted
        loop
        playsInline
        // Loaded when it comes into view, not with the page.
        preload="none"
        aria-label={`Video of ${trip.name}`}
        className="size-full object-cover"
      />
      <button
        type="button"
        className={cn(
          pill,
          'absolute bottom-3 left-3 outline-none focus-visible:ring-[3px] focus-visible:ring-white',
        )}
        aria-label={stopped ? 'Play the video' : 'Pause the video'}
        onClick={() => setStopped(!stopped)}
      >
        {stopped ? (
          <Play aria-hidden className="size-4 fill-current" />
        ) : (
          <Pause aria-hidden className="size-4 fill-current" />
        )}
        {stopped ? 'Play' : 'Pause'}
      </button>
    </>
  );
}
