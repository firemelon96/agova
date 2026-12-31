'use client';

import {
  serviceVideoResponseSchema,
  VIDEO_MAX_SECONDS,
  type ServiceVideo,
} from '@agova/validation';
import { Film } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { API_GENERIC_ERROR, apiErrorMessage, apiRequest } from '@/lib/api-client';
import {
  captureFrame,
  FIRST_FRAME_SECONDS,
  prepareVideo,
  VideoRefused,
  videoSummary,
  type VideoProblem,
} from '@/lib/highlight-video';
import { notify } from '@/lib/notify';
import { VideoFrameDialog } from './video-frame-dialog';

interface ServiceVideoManagerProps {
  organizationId: string;
  serviceId: string;
  serviceName: string;
  video: ServiceVideo | null;
  /** Owners and admins add, change and remove the video; staff only see it. */
  canManage: boolean;
  /** Off the Website plan guests do not see the video: a saved one can only be removed. */
  removeOnly?: boolean;
}

const HINT = `MP4 or MOV, portrait, up to ${VIDEO_MAX_SECONDS} seconds. Sound is removed.`;
const ACCEPT = 'video/mp4,video/quicktime,.mp4,.mov';

/** Preparing in the browser, with how far it is; then sending, which has no measure. */
type Work = { step: 'preparing'; percent: number } | { step: 'saving' };

/**
 * A trip's highlight video (ADR-0018 decision 9): one portrait clip, made ready in this browser,
 * then sent with the frame guests see before it plays. Saves on its own, as photos do.
 */
export function ServiceVideoManager({
  organizationId,
  serviceId,
  serviceName,
  video,
  canManage,
  removeOnly = false,
}: ServiceVideoManagerProps) {
  const [current, setCurrent] = useState(video);
  const [work, setWork] = useState<Work | null>(null);
  const [problem, setProblem] = useState<VideoProblem | null>(null);
  const [choosingFrame, setChoosingFrame] = useState(false);
  const [askRemove, setAskRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const path = `/api/v1/organizations/${organizationId}/services/${serviceId}/video` as const;
  const canChange = canManage && !removeOnly;
  const working = work !== null;

  // Leaving the page stops the work: ask first, and stop it if the page goes anyway.
  useEffect(() => {
    if (!working) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [working]);
  useEffect(() => () => abort.current?.abort(), []);

  async function add(file: File) {
    const controller = new AbortController();
    abort.current = controller;
    const { signal } = controller;
    setProblem(null);
    setWork({ step: 'preparing', percent: 0 });
    try {
      const prepared = await prepareVideo(file, {
        signal,
        onProgress: (done) =>
          setWork({ step: 'preparing', percent: Math.min(100, Math.floor(done * 100)) }),
      });
      const poster = await captureFrame(prepared, FIRST_FRAME_SECONDS);
      signal.throwIfAborted();
      setWork({ step: 'saving' });
      const form = new FormData();
      form.append('video', prepared, 'video.mp4');
      form.append('poster', poster, 'poster.jpg');
      const res = await fetch(path, { method: 'POST', body: form, signal });
      if (!res.ok) {
        setProblem({ title: 'The video was not saved.', detail: await apiErrorMessage(res) });
        return;
      }
      const parsed = serviceVideoResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        setProblem({ title: 'The video was not saved.', detail: API_GENERIC_ERROR });
        return;
      }
      setCurrent(parsed.data.video);
      notify.success('Video saved.');
    } catch (err) {
      if (signal.aborted) return;
      setProblem(
        err instanceof VideoRefused
          ? err.problem
          : {
              title: 'The upload did not finish.',
              detail: 'Check your connection and try again.',
            },
      );
    } finally {
      abort.current = null;
      setWork(null);
    }
  }

  async function remove() {
    setRemoving(true);
    setRemoveError(null);
    try {
      const res = await apiRequest(path, 'DELETE');
      if (!res.ok) {
        setRemoveError(await apiErrorMessage(res));
        return;
      }
      setCurrent(null);
      setAskRemove(false);
      notify.success('Video removed.');
    } catch {
      notify.networkError();
    } finally {
      setRemoving(false);
    }
  }

  const choose = () => input.current?.click();

  return (
    <div className="grid gap-4" aria-busy={working}>
      {canChange && (
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          hidden
          data-testid="video-input"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void add(file);
          }}
        />
      )}

      {work ? (
        <Preparing work={work} onCancel={() => abort.current?.abort()} />
      ) : (
        <>
          {problem && (
            <Notice tone="error">
              <p>
                <strong className="font-semibold">{problem.title}</strong> {problem.detail}
              </p>
            </Notice>
          )}
          {current ? (
            <div className="flex flex-wrap gap-5" data-testid="video-saved">
              <video
                key={current.id}
                src={current.url}
                poster={current.poster.url}
                controls
                muted
                playsInline
                preload="none"
                aria-label={`Highlight video of ${serviceName}`}
                className="aspect-[9/16] w-40 shrink-0 rounded-lg bg-muted object-cover"
              />
              <div className="flex min-w-0 flex-[1_1_10rem] flex-col items-start gap-2.5">
                <p className="text-sm font-medium" data-testid="video-summary">
                  {videoSummary(current)}
                </p>
                {canChange && (
                  <>
                    <p className="text-sm text-muted-foreground">
                      Guests see this frame before the video plays.
                    </p>
                    <Button type="button" variant="outline" onClick={() => setChoosingFrame(true)}>
                      Choose another frame
                    </Button>
                    <Button type="button" variant="outline" onClick={choose}>
                      Replace video
                    </Button>
                  </>
                )}
                {canManage && (
                  <Button
                    type="button"
                    variant="outline"
                    className="text-destructive hover:text-destructive"
                    onClick={() => {
                      setRemoveError(null);
                      setAskRemove(true);
                    }}
                  >
                    Remove video
                  </Button>
                )}
              </div>
            </div>
          ) : !canChange ? (
            <p className="text-sm text-muted-foreground">No video yet.</p>
          ) : problem ? (
            <div className="grid justify-items-start gap-3">
              <Button type="button" variant="outline" onClick={choose}>
                <Film aria-hidden />
                Choose another video
              </Button>
              <p className="text-sm text-muted-foreground">{HINT}</p>
            </div>
          ) : (
            <button
              type="button"
              onClick={choose}
              className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-muted-foreground bg-background p-4 text-center text-sm font-medium outline-none hover:bg-muted focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <Film aria-hidden className="size-7 text-primary" />
              Choose a video
              <span className="font-normal text-muted-foreground">{HINT}</span>
            </button>
          )}
        </>
      )}

      {choosingFrame && current && (
        <VideoFrameDialog
          path={path}
          video={current}
          onClose={() => setChoosingFrame(false)}
          onSaved={(next) => {
            setCurrent(next);
            setChoosingFrame(false);
          }}
        />
      )}
      <ConfirmDialog
        open={askRemove}
        onOpenChange={setAskRemove}
        title="Remove this video?"
        description="It is deleted and no longer shown to guests."
        confirmLabel="Remove video"
        pending={removing}
        onConfirm={() => void remove()}
        error={removeError && <Notice tone="error">{removeError}</Notice>}
      />
    </div>
  );
}

function Preparing({ work, onCancel }: { work: Work; onCancel: () => void }) {
  const percent = work.step === 'preparing' ? work.percent : 100;
  const label = work.step === 'preparing' ? 'Preparing your video' : 'Saving your video';
  return (
    <div className="grid justify-items-start gap-2.5">
      <p className="text-sm font-medium">
        {/* The step is announced once; the percentage is on the bar, not read out at each change. */}
        <span role="status">{label}</span>
        {work.step === 'preparing' ? `, ${percent}%` : '…'}
      </p>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        {...(work.step === 'preparing' ? { 'aria-valuenow': percent } : {})}
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-sm text-muted-foreground">
        Keep this page open. This takes about a minute.
      </p>
      <Button type="button" variant="outline" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}
