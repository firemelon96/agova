'use client';

import {
  IMAGE_UPLOAD_TYPES,
  websiteResponseSchema,
  type StoredImage,
  type WebsiteImageSlot,
  type WebsiteResponse,
} from '@agova/validation';
import { ImagePlus, Trash2 } from 'lucide-react';
import Image from 'next/image';
import { useId, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { API_GENERIC_ERROR, apiErrorMessage, apiRequest } from '@/lib/api-client';
import { notify } from '@/lib/notify';
import { photoFileProblem } from '@/lib/photos';
import { cn } from '@/lib/utils';

const ACCEPT = IMAGE_UPLOAD_TYPES.join(',');

/** How each picture is framed in the editor, as the website frames it. */
const FRAMES: Record<WebsiteImageSlot, string> = {
  logo: 'h-24 w-48 bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px] p-2',
  cover: 'aspect-[16/7] w-full',
  about: 'aspect-[4/3] w-full max-w-sm',
};

interface SiteImagePickerProps {
  organizationId: string;
  slot: WebsiteImageSlot;
  /** The picture's name in sentences, such as "logo" or "cover photo". */
  label: string;
  image: StoredImage | null;
  hint: string;
  /** The owner and admins on the Website plan; others see the picture only. */
  canEdit: boolean;
  /**
   * Remove only, for the owner and admins off the Website plan: a business can always take its
   * pictures away (owner decision, 2026-12-13). There, removing deletes the picture at once.
   */
  removeOnly?: boolean;
  /** The API's answer to a change: the site with its new draft pictures. */
  onChange: (site: WebsiteResponse) => void;
}

/**
 * One of the website's pictures (ADR-0018 decision 8). An upload or removal changes the draft at
 * once, apart from the form's text: publishing shows it. The API checks the file again.
 */
export function SiteImagePicker({
  organizationId,
  slot,
  label,
  image,
  hint,
  canEdit,
  removeOnly = false,
  onChange,
}: SiteImagePickerProps) {
  const [busy, setBusy] = useState<'upload' | 'remove' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const path = `/api/v1/organizations/${organizationId}/website/images/${slot}` as const;

  /** Shows the API's answer; false if it carried an error or nothing readable. */
  async function take(res: Response): Promise<boolean> {
    if (!res.ok) {
      setProblem(await apiErrorMessage(res));
      return false;
    }
    const parsed = websiteResponseSchema.safeParse(await res.json());
    if (!parsed.success) {
      setProblem(API_GENERIC_ERROR);
      return false;
    }
    onChange(parsed.data);
    return true;
  }

  async function upload(file: File) {
    const found = photoFileProblem(file);
    setProblem(found);
    if (found) return;
    setBusy('upload');
    const form = new FormData();
    form.append('photo', file);
    try {
      const res = await fetch(path, { method: 'PUT', body: form });
      if (await take(res)) notify.success(`${capitalise(label)} added to your draft.`);
    } catch {
      setProblem('The upload did not finish. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy('remove');
    setProblem(null);
    try {
      if (await take(await apiRequest(path, 'DELETE'))) {
        setConfirmRemove(false);
        notify.success(`${capitalise(label)} removed from your draft.`);
      }
    } catch {
      notify.networkError();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-2" aria-busy={busy !== null} data-testid={`site-image-${slot}`}>
      <p className="text-sm font-medium">{capitalise(label)}</p>
      {image ? (
        <div className={cn('relative overflow-hidden rounded-md border bg-muted', FRAMES[slot])}>
          <Image
            src={image.url}
            alt={`Your ${label}`}
            fill
            sizes="384px"
            // Already resized and compressed by the API (ADR-0018).
            unoptimized
            className={slot === 'logo' ? 'object-contain p-2' : 'object-cover'}
          />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No {label} yet.</p>
      )}
      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {removeOnly && image && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => setConfirmRemove(true)}
          >
            <Trash2 aria-hidden="true" />
            Remove {label}
          </Button>
        </div>
      )}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void upload(file);
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null}
            aria-describedby={hintId}
            onClick={() => input.current?.click()}
          >
            <ImagePlus aria-hidden="true" />
            {busy === 'upload' ? 'Uploading…' : image ? `Replace ${label}` : `Add ${label}`}
          </Button>
          {image && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy !== null}
              onClick={() => setConfirmRemove(true)}
            >
              <Trash2 aria-hidden="true" />
              Remove
            </Button>
          )}
        </div>
      )}
      {problem && <Notice tone="error">{problem}</Notice>}
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={`Remove the ${label}?`}
        description={
          removeOnly
            ? 'It is deleted from your website, draft and published copy alike. You can add another once you are on the Website plan.'
            : 'It leaves your draft now. Guests keep seeing it on your published website until you publish again.'
        }
        confirmLabel="Remove"
        pending={busy === 'remove'}
        onConfirm={() => void remove()}
      />
    </div>
  );
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
