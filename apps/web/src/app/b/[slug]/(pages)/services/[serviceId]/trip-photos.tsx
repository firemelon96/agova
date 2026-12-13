'use client';

import type { StoredImage } from '@agova/validation';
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

interface TripPhotosProps {
  name: string;
  photos: StoredImage[];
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
export function TripPhotos({ name, photos, mediaOrigin, wide }: TripPhotosProps) {
  const [cover, ...rest] = photos;
  if (!cover) return null;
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
      aria-label={`Photos of ${name}`}
      data-testid="trip-photos"
      className={cn(
        'relative grid aspect-[3/2] gap-2 overflow-hidden rounded-xl bg-muted',
        wide && 'sm:aspect-auto sm:h-80 lg:h-[440px]',
        wide && beside.length > 0 && 'sm:grid-cols-[2fr_1fr] sm:grid-rows-2',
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
      {photos.length > 1 && (
        <Dialog>
          <DialogTrigger asChild>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="absolute right-3 bottom-3 shadow-sm"
            >
              <Images aria-hidden />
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
