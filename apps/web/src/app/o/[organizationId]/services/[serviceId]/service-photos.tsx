'use client';

import {
  IMAGE_UPLOAD_TYPES,
  SERVICE_PHOTOS_MAX,
  servicePhotosResponseSchema,
  type StoredImage,
} from '@agova/validation';
import { ArrowLeft, ArrowRight, ImagePlus, Trash2 } from 'lucide-react';
import Image from 'next/image';
import { useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Notice } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { API_GENERIC_ERROR, apiErrorMessage, apiRequest } from '@/lib/api-client';
import { notify } from '@/lib/notify';
import { movePhoto, photoFileProblem } from '@/lib/photos';

interface ServicePhotosProps {
  organizationId: string;
  serviceId: string;
  photos: StoredImage[];
  /** Owners and admins add, order and remove photos; staff only see them. */
  /** "tour" or "transfer": what the texts call it. */
  typeName: string;
  canManage: boolean;
  /**
   * Off the Website plan photos are not shown to guests: saved ones can only be removed (ADR-0017,
   * amended 2026-12-15).
   */
  removeOnly?: boolean;
}

const ACCEPT = IMAGE_UPLOAD_TYPES.join(',');

/**
 * A trip's photos (ADR-0018): up to 10, the first shown first on the trip page. Each upload is
 * one request; the answers carry the whole list, which replaces what is shown.
 */
export function ServicePhotos({
  organizationId,
  serviceId,
  typeName,
  photos,
  canManage,
  removeOnly = false,
}: ServicePhotosProps) {
  const canArrange = canManage && !removeOnly;
  const [current, setCurrent] = useState(photos);
  const [busy, setBusy] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [removing, setRemoving] = useState<StoredImage | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const path = `/api/v1/organizations/${organizationId}/services/${serviceId}/photos` as const;
  const room = SERVICE_PHOTOS_MAX - current.length;

  /** The photos an answer carries, or null if it carries none. */
  async function photosFrom(res: Response): Promise<StoredImage[] | null> {
    const parsed = servicePhotosResponseSchema.safeParse(await res.json());
    return parsed.success ? parsed.data.photos : null;
  }

  async function upload(files: File[]) {
    const found: string[] = [];
    const fit = files.slice(0, room);
    if (files.length > room) {
      found.push(
        `A ${typeName} can have at most ${SERVICE_PHOTOS_MAX} photos: ${files.length - room} not added.`,
      );
    }
    let added = 0;
    for (const [i, file] of fit.entries()) {
      const problem = photoFileProblem(file);
      if (problem) {
        found.push(problem);
        continue;
      }
      setBusy(fit.length > 1 ? `Uploading ${i + 1} of ${fit.length}…` : 'Uploading…');
      const form = new FormData();
      form.append('photo', file);
      try {
        const res = await fetch(path, { method: 'POST', body: form });
        if (!res.ok) {
          found.push(`${file.name}: ${await apiErrorMessage(res)}`);
          // Full, or uploads off: the rest would be refused too.
          if (res.status === 409 || res.status === 503) break;
          continue;
        }
        const next = await photosFrom(res);
        if (next) setCurrent(next);
        added += 1;
      } catch {
        found.push(`${file.name}: the upload did not finish. Check your connection and try again.`);
      }
    }
    setBusy(null);
    setProblems(found);
    if (added > 0) notify.success(added === 1 ? 'Photo added.' : `${added} photos added.`);
  }

  async function reorder(next: StoredImage[]) {
    setBusy('Saving the order…');
    setProblems([]);
    try {
      const res = await apiRequest(path, 'PUT', { imageIds: next.map((p) => p.id) });
      if (!res.ok) {
        setProblems([await apiErrorMessage(res)]);
        return;
      }
      const saved = await photosFrom(res);
      if (saved) setCurrent(saved);
      else setProblems([API_GENERIC_ERROR]);
    } catch {
      notify.networkError();
    } finally {
      setBusy(null);
    }
  }

  async function remove(photo: StoredImage) {
    setBusy('Removing…');
    setRemoveError(null);
    try {
      const res = await apiRequest(`${path}/${photo.id}`, 'DELETE');
      if (!res.ok) {
        setRemoveError(await apiErrorMessage(res));
        return;
      }
      const next = await photosFrom(res);
      if (next) setCurrent(next);
      setRemoving(null);
      notify.success('Photo removed.');
    } catch {
      notify.networkError();
    } finally {
      setBusy(null);
    }
  }

  const pending = busy !== null;

  return (
    <div className="grid gap-4" aria-busy={pending}>
      {current.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="photos-empty">
          {canArrange
            ? `No photos yet. Add up to 10; the first one leads on the ${typeName} page.`
            : 'No photos yet.'}
        </p>
      ) : (
        <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="photos">
          {current.map((photo, i) => (
            <li key={photo.id} className="grid gap-2">
              <div className="relative aspect-[4/3] overflow-hidden rounded-md border bg-muted">
                <Image
                  src={photo.url}
                  alt={`Photo ${i + 1} of ${current.length}`}
                  width={photo.width}
                  height={photo.height}
                  // Already resized and compressed by the API (ADR-0018).
                  unoptimized
                  className="size-full object-cover"
                />
                {i === 0 && !removeOnly && (
                  <Badge className="absolute top-2 left-2" variant="secondary">
                    Cover
                  </Badge>
                )}
              </div>
              {canManage && (
                <div className="flex items-center justify-between gap-1">
                  <div className={canArrange ? 'flex gap-1' : 'hidden'}>
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      aria-label={`Move photo ${i + 1} earlier`}
                      disabled={pending || i === 0}
                      onClick={() => void reorder(movePhoto(current, i, i - 1))}
                    >
                      <ArrowLeft aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      aria-label={`Move photo ${i + 1} later`}
                      disabled={pending || i === current.length - 1}
                      onClick={() => void reorder(movePhoto(current, i, i + 1))}
                    >
                      <ArrowRight aria-hidden />
                    </Button>
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={`Remove photo ${i + 1}`}
                    disabled={pending}
                    onClick={() => {
                      setRemoveError(null);
                      setRemoving(photo);
                    }}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}

      {problems.length > 0 && (
        <Notice tone="error">
          {problems.length === 1 ? (
            problems[0]
          ) : (
            <ul className="grid gap-1">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </Notice>
      )}

      {canArrange && (
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            data-testid="photo-input"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              if (files.length > 0) void upload(files);
            }}
          />
          <Button
            type="button"
            variant="outline"
            disabled={pending || room === 0}
            onClick={() => input.current?.click()}
          >
            <ImagePlus aria-hidden />
            Add photos
          </Button>
          <p className="text-sm text-muted-foreground" role="status">
            {busy ??
              (room === 0
                ? `This ${typeName} has 10 photos, the most it can have.`
                : `JPEG, PNG or WebP, up to 10 MB each. ${current.length} of ${SERVICE_PHOTOS_MAX}.`)}
          </p>
        </div>
      )}

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Remove this photo?"
        description={`It is deleted and no longer shown on the ${typeName} page.`}
        confirmLabel="Remove photo"
        pending={pending}
        onConfirm={() => removing && void remove(removing)}
        error={removeError && <Notice tone="error">{removeError}</Notice>}
      />
    </div>
  );
}
