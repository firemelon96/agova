'use client';

import { Play } from 'lucide-react';
import Image, { type StaticImageData } from 'next/image';
import { useState } from 'react';
import bookButtonPoster from '@/assets/marketing/video-book-button.jpg';
import websitePoster from '@/assets/marketing/video-website.jpg';
import { cn } from '@/lib/utils';
import { sectionHeading } from './styles';

interface Demo {
  id: string;
  choice: string;
  line: string;
  playLabel: string;
  videoLabel: string;
  src: string;
  poster: StaticImageData;
  steps: [time: string, step: string][];
}

const DEMOS: [Demo, Demo] = [
  {
    id: 'book-button',
    choice: 'I have a website',
    line: 'Keep your website and add a Book button. Guests choose and book in a pop-up.',
    playLabel: 'Play: add a Book button to your website',
    videoLabel: 'Adding a Book button to your website',
    src: '/videos/book-button.mp4',
    poster: bookButtonPoster,
    steps: [
      ['0:05', 'Create your trip'],
      ['0:17', 'Copy the booking code'],
      ['0:20', 'Paste it into your website'],
      ['0:25', 'A guest books in the pop-up'],
      ['0:46', 'The booking is in your dashboard'],
    ],
  },
  {
    id: 'website',
    choice: 'I need a website',
    line: 'Start from a ready design and make it yours. Your trips appear on it by themselves.',
    playLabel: 'Play: get a website that takes bookings',
    videoLabel: 'Getting a website that takes bookings',
    src: '/videos/website.mp4',
    poster: websitePoster,
    steps: [
      ['0:05', 'Create your trip'],
      ['0:18', 'Add your logo'],
      ['0:20', 'Set your colour, headline and cover'],
      ['0:28', 'Your website is live'],
      ['0:49', 'The booking is in your dashboard'],
    ],
  },
];

/**
 * The two one-minute recordings, one at a time. A video is fetched only once Play is pressed, and
 * starts muted: its controls turn the sound on.
 * Both step lists are in the page, so what the videos show can also be read (and searched).
 */
export function VideoDemo() {
  const [chosen, setChosen] = useState(DEMOS[0].id);
  const [playing, setPlaying] = useState(false);
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div className="max-w-[620px]">
          <h2 id="how-heading" className={sectionHeading}>
            See a booking happen in one minute
          </h2>
          {DEMOS.map((demo) => (
            <p
              key={demo.id}
              hidden={demo.id !== chosen}
              className="mt-3 text-lg text-muted-foreground"
            >
              {demo.line}
            </p>
          ))}
        </div>
        <div
          role="group"
          aria-label="Which video"
          className="flex gap-1 rounded-xl bg-primary/12 p-1 max-md:w-full"
        >
          {DEMOS.map((demo) => (
            <button
              key={demo.id}
              type="button"
              aria-pressed={demo.id === chosen}
              onClick={() => {
                if (demo.id === chosen) return;
                setChosen(demo.id);
                setPlaying(false);
              }}
              className={cn(
                'min-h-12 flex-1 cursor-pointer rounded-lg px-2 text-[15px] font-semibold whitespace-nowrap transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:px-5.5 md:text-base',
                demo.id === chosen ? 'bg-card text-info-text' : 'text-muted-foreground',
              )}
            >
              {demo.choice}
            </button>
          ))}
        </div>
      </div>
      {DEMOS.map((demo) => (
        <div
          key={demo.id}
          hidden={demo.id !== chosen}
          className={cn(
            'mt-6 gap-6 md:mt-9 lg:grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)] lg:gap-10',
            demo.id === chosen && 'grid',
          )}
        >
          {playing && demo.id === chosen ? (
            <video
              // The Play button that had the focus is gone; its video takes it.
              ref={(video) => video?.focus()}
              src={demo.src}
              poster={demo.poster.src}
              aria-label={demo.videoLabel}
              controls
              autoPlay
              muted
              playsInline
              className="aspect-video w-full rounded-[14px] bg-brand"
            />
          ) : (
            <button
              type="button"
              aria-label={demo.playLabel}
              onClick={() => setPlaying(true)}
              className="group relative block cursor-pointer overflow-hidden rounded-[14px] bg-brand outline-none focus-visible:ring-4 focus-visible:ring-ring"
            >
              <Image
                src={demo.poster}
                alt=""
                sizes="(min-width: 1280px) 820px, (min-width: 1024px) 66vw, 100vw"
                className="aspect-video h-auto w-full object-cover"
              />
              <span className="absolute top-1/2 left-1/2 flex size-19 -translate-1/2 items-center justify-center rounded-full border-4 border-white bg-primary text-white transition-transform motion-safe:group-hover:scale-106">
                <Play aria-hidden="true" className="size-6.5 fill-current" />
              </span>
              <span className="absolute right-3 bottom-3 rounded-sm bg-brand px-2 py-0.5 text-sm font-semibold text-brand-foreground">
                1:00
              </span>
            </button>
          )}
          <ol>
            {demo.steps.map(([time, step]) => (
              <li key={time} className="flex gap-4 border-b border-primary/25 py-3.5">
                <span className="w-10 shrink-0 font-semibold text-info-text tabular-nums">
                  {time}
                </span>
                <span className="font-medium">{step}</span>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </>
  );
}
