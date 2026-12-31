import {
  VIDEO_HEIGHT,
  VIDEO_MAX_BYTES,
  VIDEO_MAX_DURATION_MS,
  VIDEO_MAX_SECONDS,
  VIDEO_POSTER_MAX_BYTES,
  VIDEO_WIDTH,
} from '@agova/validation';

// Highlight videos (ADR-0018 decision 9): the owner's browser turns a phone's clip into the one
// form the API accepts, 720 x 1280 H.264 without sound or metadata. The library that does it is
// large, so it loads only when a video is chosen.

/** Why a clip cannot be used: what is wrong, then what to do. */
export interface VideoProblem {
  title: string;
  detail: string;
}

export class VideoRefused extends Error {
  constructor(readonly problem: VideoProblem) {
    super(problem.title);
    this.name = 'VideoRefused';
  }
}

/** Above any 30-second phone clip, 4K included. */
const SOURCE_MAX_BYTES = 1024 * 1024 * 1024;
/** Clear at this size, and about 7.5 MB for 30 seconds. */
const BITRATE = 2_000_000;
const JPEG_QUALITIES = [0.85, 0.7, 0.5, 0.3];

const NOT_A_VIDEO: VideoProblem = {
  title: 'This file could not be read as a video.',
  detail: 'Choose an MP4 or MOV.',
};
const CANNOT_DECODE: VideoProblem = {
  title: 'This browser cannot read this video.',
  detail: 'Try Safari or the latest Chrome, or save the video as MP4 (H.264) first.',
};
const CANNOT_ENCODE: VideoProblem = {
  title: 'This browser cannot prepare videos.',
  detail: 'Use the latest Chrome, Edge or Safari on a computer.',
};
const TOO_BUSY: VideoProblem = {
  title: 'This video is too large, even when made smaller.',
  detail: 'Choose a shorter one.',
};

/** Why a clip of this size, shape and length cannot be used, or null. */
export function clipProblem(clip: {
  width: number;
  height: number;
  seconds: number;
}): VideoProblem | null {
  if (clip.width > clip.height) {
    return {
      title: 'This video is sideways.',
      detail: 'Choose one filmed with the phone upright, or crop it to portrait first.',
    };
  }
  if (clip.width === clip.height) {
    return {
      title: 'This video is square.',
      detail: 'Choose one filmed with the phone upright, or crop it to portrait first.',
    };
  }
  if (clip.seconds * 1000 > VIDEO_MAX_DURATION_MS) {
    return {
      title: `This video is ${Math.round(clip.seconds)} seconds long.`,
      detail: `Trim it to ${VIDEO_MAX_SECONDS} seconds or less, then choose it again.`,
    };
  }
  return null;
}

/** "24 seconds". */
export function videoLength(durationMs: number): string {
  const seconds = Math.max(1, Math.round(durationMs / 1000));
  return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
}

/** "24 seconds, 6.2 MB". */
export function videoSummary({ durationMs, bytes }: { durationMs: number; bytes: number }): string {
  const megabytes = Math.max(0.1, bytes / (1024 * 1024)).toFixed(1);
  return `${videoLength(durationMs)}, ${megabytes} MB`;
}

/** The bitrate for a second try, when the first came out over the limit; with room to spare. */
export function smallerBitrate(bitrate: number, bytes: number): number {
  return Math.floor(((bitrate * VIDEO_MAX_BYTES) / bytes) * 0.8);
}

/**
 * Turns a clip into the form the API accepts. `onProgress` gets 0 to 1, starting again if a very
 * busy clip needs a second try. Rejects with VideoRefused for a clip that cannot be used, and with
 * the signal's reason when cancelled.
 */
export async function prepareVideo(
  file: File,
  { onProgress, signal }: { onProgress: (done: number) => void; signal: AbortSignal },
): Promise<Blob> {
  if (file.size > SOURCE_MAX_BYTES) {
    throw new VideoRefused({
      title: 'This file is larger than 1 GB.',
      detail: `Trim the video to ${VIDEO_MAX_SECONDS} seconds or less, then choose it again.`,
    });
  }
  const media = await import('mediabunny');
  signal.throwIfAborted();

  const read = async () => {
    const input = new media.Input({
      formats: [media.MP4, media.QTFF],
      source: new media.BlobSource(file),
    });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) throw new VideoRefused(NOT_A_VIDEO);
      return {
        input,
        track,
        width: await track.getDisplayWidth(),
        height: await track.getDisplayHeight(),
        seconds: await track.computeDuration(),
      };
    } catch (err) {
      input.dispose();
      if (err instanceof VideoRefused) throw err;
      throw new VideoRefused(NOT_A_VIDEO);
    }
  };

  const convert = async (bitrate: number): Promise<ArrayBuffer> => {
    const { input, track, ...clip } = await read();
    try {
      const problem = clipProblem(clip);
      if (problem) throw new VideoRefused(problem);
      if (!(await track.canDecode())) throw new VideoRefused(CANNOT_DECODE);
      if (
        !(await media.canEncodeVideo('avc', { width: VIDEO_WIDTH, height: VIDEO_HEIGHT, bitrate }))
      ) {
        throw new VideoRefused(CANNOT_ENCODE);
      }
      const target = new media.BufferTarget();
      const conversion = await media.Conversion.init({
        input,
        output: new media.Output({
          format: new media.Mp4OutputFormat({ fastStart: 'in-memory' }),
          target,
        }),
        video: (videoTrack) =>
          videoTrack.id === track.id
            ? {
                width: VIDEO_WIDTH,
                height: VIDEO_HEIGHT,
                fit: 'cover',
                codec: 'avc',
                frameRate: 30,
                bitrate,
                forceTranscode: true,
                // Turned upright in the pictures themselves, not by a note to the player.
                allowTransformationMetadata: false,
              }
            : { discard: true },
        audio: { discard: true },
        trim: { start: 0, end: Math.min(VIDEO_MAX_SECONDS, clip.seconds) },
        // None of the clip's own: phones write the place it was filmed there.
        tags: {},
        showWarnings: false,
      });
      if (!conversion.isValid) throw new VideoRefused(CANNOT_DECODE);
      conversion.onProgress = onProgress;
      const cancel = () => void conversion.cancel();
      signal.addEventListener('abort', cancel, { once: true });
      try {
        signal.throwIfAborted();
        await conversion.execute();
      } finally {
        signal.removeEventListener('abort', cancel);
      }
      signal.throwIfAborted();
      if (!target.buffer) throw new VideoRefused(CANNOT_DECODE);
      return target.buffer;
    } catch (err) {
      signal.throwIfAborted();
      // The library's own errors: a damaged clip, or a decoder that gave up part way.
      if (!(err instanceof VideoRefused)) throw new VideoRefused(CANNOT_DECODE);
      throw err;
    } finally {
      input.dispose();
    }
  };

  let video = await convert(BITRATE);
  if (video.byteLength > VIDEO_MAX_BYTES) {
    video = await convert(smallerBitrate(BITRATE, video.byteLength));
  }
  if (video.byteLength > VIDEO_MAX_BYTES) throw new VideoRefused(TOO_BUSY);
  return new Blob([video], { type: 'video/mp4' });
}

/** The first frame offered: a second in, past a shaky or black start. */
export const FIRST_FRAME_SECONDS = 1;

/** The frame shown at `seconds` of a prepared video, as a JPEG small enough to send. */
export async function captureFrame(video: Blob, seconds: number): Promise<Blob> {
  const media = await import('mediabunny');
  const input = new media.Input({ formats: [media.MP4], source: new media.BlobSource(video) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new VideoRefused(NOT_A_VIDEO);
    const sink = new media.CanvasSink(track, {
      width: VIDEO_WIDTH,
      height: VIDEO_HEIGHT,
      fit: 'fill',
    });
    // The last frame at or before the time, so a time past the end gives the last one.
    const frame = await sink.getCanvas(seconds);
    if (!frame) throw new VideoRefused(CANNOT_DECODE);
    for (const quality of JPEG_QUALITIES) {
      const jpeg = await toJpeg(frame.canvas, quality);
      if (jpeg && jpeg.size <= VIDEO_POSTER_MAX_BYTES) return jpeg;
    }
    throw new VideoRefused(CANNOT_DECODE);
  } finally {
    input.dispose();
  }
}

function toJpeg(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  quality: number,
): Promise<Blob | null> {
  if (canvas instanceof HTMLCanvasElement) {
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  }
  return canvas.convertToBlob({ type: 'image/jpeg', quality });
}
