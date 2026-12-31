import { IMAGE_UPLOAD_MAX_BYTES, VIDEO_MAX_BYTES, VIDEO_POSTER_MAX_BYTES } from '@agova/validation';
import busboy from 'busboy';
import type { Request } from 'express';
import { DomainError } from '../http';

/** The form field a photo comes in. */
export const PHOTO_FIELD = 'photo';

export const TOO_LARGE = 'The photo is larger than 10 MB.';
export const VIDEO_TOO_LARGE = 'The video is larger than 10 MB.';
export const POSTER_TOO_LARGE = 'The picture for the video is too large.';

/** Room for the form's own lines around the files. */
const FORM_OVERHEAD_BYTES = 64 * 1024;

const UNREADABLE = 'The upload could not be read. Try again.';

interface UploadSpec<Field extends string> {
  /** The files the form must carry, each once, and the most each may weigh. */
  files: Record<Field, { maxBytes: number; tooLarge: string }>;
  /** Not a form at all. */
  notForm: string;
  /** Another field, or more files than asked for. */
  wrongParts: string;
  /** A file is missing. */
  missing: string;
}

/**
 * Reads the named files of a multipart/form-data upload into memory (ADR-0018 decision 2).
 * Refuses, as a DomainError, a request that is not multipart, any file or field not asked for, a
 * missing file, and a file over its limit: reading stops there, so a larger body is never held
 * whole. A declared body over the limits is refused before it is read.
 */
function readUpload<Field extends string>(
  req: Request,
  { files, notForm, wrongParts, missing }: UploadSpec<Field>,
): Promise<Record<Field, Uint8Array>> {
  const names = Object.keys(files) as Field[];
  const limits = names.map((name) => files[name]);
  const total = limits.reduce((sum, { maxBytes }) => sum + maxBytes, 0);
  // Named for the largest file: that is the one that is too large.
  const largest = limits.reduce((a, b) => (b.maxBytes > a.maxBytes ? b : a));
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > total + FORM_OVERHEAD_BYTES) {
    return Promise.reject(new DomainError('BAD_REQUEST', largest.tooLarge));
  }
  let parser: busboy.Busboy;
  try {
    parser = busboy({
      headers: req.headers,
      // busboy signals a limit when the count reaches it: one part more lets an extra part be
      // seen and refused, and the files and fields limits refuse it as it starts.
      limits: {
        files: names.length,
        fields: 0,
        parts: names.length + 1,
        fileSize: largest.maxBytes,
      },
    });
  } catch {
    // Not multipart/form-data, or no boundary.
    return Promise.reject(new DomainError('BAD_REQUEST', notForm));
  }

  return new Promise((resolve, reject) => {
    const received = new Map<Field, Buffer[]>();
    let settled = false;
    const settle = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      outcome();
    };
    // A refused upload is not read to its end: reading stops, and the connection closes after
    // the answer, so a sender cannot keep streaming what will be thrown away.
    const refuse = (message: string) =>
      settle(() => {
        req.unpipe(parser);
        req.res?.setHeader('connection', 'close');
        received.clear();
        reject(new DomainError('BAD_REQUEST', message));
      });

    parser.on('file', (field, stream) => {
      // A body that ends inside a file fails on the file's own stream. Unheard, that error would
      // end the whole process, so listen before anything else.
      stream.on('error', () => refuse(UNREADABLE));
      const name = names.find((n) => n === field);
      if (!name || received.has(name)) {
        stream.resume();
        refuse(wrongParts);
        return;
      }
      const { maxBytes, tooLarge } = files[name];
      const chunks: Buffer[] = [];
      let size = 0;
      received.set(name, chunks);
      stream.on('data', (chunk: Buffer) => {
        size += chunk.byteLength;
        if (size > maxBytes) refuse(tooLarge);
        if (!settled) chunks.push(chunk);
      });
      stream.on('limit', () => {
        stream.resume();
        refuse(tooLarge);
      });
    });
    parser.on('field', () => refuse(wrongParts));
    parser.on('filesLimit', () => refuse(wrongParts));
    parser.on('fieldsLimit', () => refuse(wrongParts));
    parser.on('partsLimit', () => refuse(wrongParts));
    parser.on('error', () => refuse(UNREADABLE));
    parser.on('close', () => {
      if (received.size < names.length) {
        refuse(missing);
        return;
      }
      settle(() =>
        resolve(
          Object.fromEntries<Uint8Array>(
            names.map((name) => [name, Buffer.concat(received.get(name) ?? [])]),
          ) as Record<Field, Uint8Array>,
        ),
      );
    });
    // The sender went away before the upload ended: nothing to answer, but nothing left waiting.
    req.on('close', () => {
      if (!req.complete) refuse(UNREADABLE);
    });
    req.pipe(parser);
  });
}

/** The one photo of a photo upload, at most IMAGE_UPLOAD_MAX_BYTES. */
export async function readPhotoUpload(req: Request): Promise<Uint8Array> {
  const { photo } = await readUpload(req, {
    files: { [PHOTO_FIELD]: { maxBytes: IMAGE_UPLOAD_MAX_BYTES, tooLarge: TOO_LARGE } },
    notForm: 'Send the photo as a form upload.',
    wrongParts: 'Send one photo.',
    missing: 'Choose a photo to upload.',
  });
  return photo;
}

const POSTER = { maxBytes: VIDEO_POSTER_MAX_BYTES, tooLarge: POSTER_TOO_LARGE };

/** A highlight video and its still picture: together they fit nginx's 11 MB body limit. */
export function readVideoUpload(req: Request): Promise<Record<'video' | 'poster', Uint8Array>> {
  return readUpload(req, {
    files: { video: { maxBytes: VIDEO_MAX_BYTES, tooLarge: VIDEO_TOO_LARGE }, poster: POSTER },
    notForm: 'Send the video as a form upload.',
    wrongParts: 'Send one video and one picture for it.',
    missing: 'Send the video and the picture for it.',
  });
}

/** Another still picture for a saved video. */
export async function readPosterUpload(req: Request): Promise<Uint8Array> {
  const { poster } = await readUpload(req, {
    files: { poster: POSTER },
    notForm: 'Send the picture as a form upload.',
    wrongParts: 'Send one picture.',
    missing: 'Choose a frame to use.',
  });
  return poster;
}
