'use client';

import type { ServiceVideo, StoredImage } from '@agova/validation';
import { Images } from 'lucide-react';
import Image from 'next/image';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { isResizable } from '@/lib/photos';
import { cn } from '@/lib/utils';
import { WatchTile } from '../../../trip-video';

interface TripPhotosProps {
  name: string;
  photos: StoredImage[];
  /** The highlight video, a tall tile after the photos (ADR-0018 decision 9). */
  video: ServiceVideo | null;
  /** What the video's player says of the trip. */
  price: string | null;
  fact: string | null;
  /** The bucket's public origin: photos from it are resized for each screen. */
  mediaOrigin: string | undefined;
  /** The hosted page on a wide screen: the collage. Otherwise, the cover alone. */
  wide: boolean;
}

/**
 * A trip's photos on its page (ADR-0018; wireframe "trip page, two columns", accepted
 * 2026-12-13). Wide screens show a collage: the cover large on the left, the next two stacked
 * beside it. Phones and the widget show the cover. Every photo can be opened in a list.
 */
export function TripPhotos({
  name,
  photos,
  video,
  price,
  fact,
  mediaOrigin,
  wide,
}: TripPhotosProps) {
  const [cover, ...rest] = photos;
  const watch = (className: string) =>
    video && (
      <WatchTile
        name={name}
        video={video}
        price={price}
        fact={fact}
        mediaOrigin={mediaOrigin}
        dates="#availability"
        className={className}
      />
    );
  if (!cover) return watch('aspect-[9/16] w-full max-w-60 rounded-xl');
  const beside = wide ? rest.slice(0, 2) : [];
  const photo = (image: StoredImage, sizes: string, first = false) => (
    <Image
      src={image.url}
      alt={first ? `${name}, photo 1 of ${photos.length}` : ''}
      fill
      sizes={sizes}
      // The cover is the first thing a guest sees: fetched at once, not when scrolled to.
      preload={first}
      loading={first ? 'eager' : 'lazy'}
      unoptimized={!isResizable(image.url, mediaOrigin)}
      className="object-cover"
    />
  );

  return (
    <div
      role="group"
      aria-label={video ? `Photos and video of ${name}` : `Photos of ${name}`}
      data-testid="trip-photos"
      className={cn(
        'relative grid gap-2 overflow-hidden rounded-xl',
        // With a video the row's height is the tall tile's; without one, the cover's shape.
        video ? 'h-60 grid-cols-[minmax(0,1fr)_135px]' : 'aspect-[3/2] bg-muted',
        wide && 'sm:aspect-auto sm:h-80 lg:h-[440px]',
        wide && beside.length > 0 && 'sm:grid-rows-2',
        wide && beside.length > 0 && !video && 'sm:grid-cols-[2fr_1fr]',
        wide &&
          video &&
          (beside.length > 0
            ? 'sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_180px] lg:grid-cols-[minmax(0,1fr)_236px_248px]'
            : 'sm:grid-cols-[minmax(0,1fr)_180px] lg:grid-cols-[minmax(0,1fr)_248px]'),
      )}
    >
      <div className={cn('relative min-h-0', beside.length > 0 && 'sm:row-span-2')}>
        {photo(
          cover,
          wide ? '(min-width: 1024px) 640px, (min-width: 640px) 66vw, 100vw' : '100vw',
          true,
        )}
      </div>
      {beside.map((image, i) => (
        <div
          key={image.id}
          className={cn('relative hidden min-h-0 sm:block', beside.length === 1 && 'sm:row-span-2')}
        >
          {photo(image, '(min-width: 1024px) 320px, 33vw')}
          <span className="sr-only">{`Photo ${i + 2} of ${photos.length}`}</span>
        </div>
      ))}
      {watch(cn(beside.length > 0 && 'sm:col-start-3 sm:row-span-2 sm:row-start-1'))}
      {photos.length > 1 && (
        <Dialog>
          <DialogTrigger asChild>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className={cn(
                'absolute shadow-sm',
                // The video's own button is on the right.
                video ? 'bottom-2 left-2 sm:bottom-3 sm:left-3' : 'right-3 bottom-3',
              )}
            >
              <Images aria-hidden className={cn(video && 'hidden sm:block')} />
              See all {photos.length} photos
            </Button>
          </DialogTrigger>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>{name}</DialogTitle>
              <DialogDescription>{photos.length} photos</DialogDescription>
            </DialogHeader>
            <ul className="grid gap-3">
              {photos.map((image, i) => (
                <li key={image.id}>
                  <Image
                    src={image.url}
                    alt={`${name}, photo ${i + 1} of ${photos.length}`}
                    width={image.width}
                    height={image.height}
                    sizes="(min-width: 768px) 720px, 100vw"
                    unoptimized={!isResizable(image.url, mediaOrigin)}
                    className="h-auto w-full rounded-lg"
                  />
                </li>
              ))}
            </ul>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
