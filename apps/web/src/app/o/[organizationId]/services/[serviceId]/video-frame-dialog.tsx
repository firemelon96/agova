'use client';

import { serviceVideoResponseSchema, type ServiceVideo } from '@agova/validation';
import { useEffect, useRef, useState } from 'react';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Slider } from '@/components/ui/slider';
import { API_GENERIC_ERROR, apiErrorMessage } from '@/lib/api-client';
import { captureFrame, FIRST_FRAME_SECONDS } from '@/lib/highlight-video';
import { notify } from '@/lib/notify';

interface VideoFrameDialogProps {
  /** The trip's video API path. */
  path: string;
  video: ServiceVideo;
  onClose: () => void;
  onSaved: (video: ServiceVideo | null) => void;
}

/**
 * Picks the frame guests see before the video plays. The video comes through the API here, not
 * from the media address: a browser lets a page copy pictures only from its own origin's video.
 */
export function VideoFrameDialog({ path, video, onClose, onSaved }: VideoFrameDialogProps) {
  const seconds = video.durationMs / 1000;
  const [file, setFile] = useState<{ blob: Blob; url: string } | null>(null);
  const [at, setAt] = useState(Math.min(FIRST_FRAME_SECONDS, seconds / 2));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const player = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    let url: string | null = null;
    const load = async () => {
      try {
        const res = await fetch(`${path}/file`, { signal: controller.signal });
        if (!res.ok) {
          setError(await apiErrorMessage(res));
          return;
        }
        const blob = await res.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setFile({ blob, url });
      } catch {
        if (!controller.signal.aborted) {
          setError('The video could not be loaded. Check your connection and try again.');
        }
      }
    };
    void load();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);

  function show(time: number) {
    setAt(time);
    if (player.current) player.current.currentTime = time;
  }

  async function save() {
    if (!file) return;
    setSaving(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('poster', await captureFrame(file.blob, at), 'poster.jpg');
      const res = await fetch(`${path}/${video.id}/poster`, { method: 'PUT', body: form });
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      const parsed = serviceVideoResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        setError(API_GENERIC_ERROR);
        return;
      }
      notify.success('Frame saved.');
      onSaved(parsed.data.video);
    } catch {
      setError('The frame was not saved. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Choose another frame</DialogTitle>
          <DialogDescription>Guests see it before the video plays.</DialogDescription>
        </DialogHeader>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="mx-auto aspect-[9/16] h-[min(24rem,45vh)] overflow-hidden rounded-lg bg-muted">
          {file && (
            <video
              ref={player}
              src={file.url}
              muted
              playsInline
              preload="auto"
              aria-label="The frame chosen"
              className="size-full object-cover"
              onLoadedMetadata={() => show(at)}
            />
          )}
        </div>
        <Slider
          aria-label="Moment in the video"
          thumbValueText={`${at.toFixed(1)} seconds`}
          min={0}
          max={seconds}
          step={0.1}
          value={[at]}
          disabled={!file || saving}
          onValueChange={([time]) => time !== undefined && show(time)}
        />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void save()} disabled={!file || saving}>
            {saving ? 'Please wait…' : 'Use this frame'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
