import { IMAGE_MAX_EDGE, IMAGE_UPLOAD_MAX_BYTES } from '@agova/validation';
import sharp from 'sharp';
import { DomainError } from '../http';

// Decoded images are not kept between requests: memory stays with the upload in progress.
sharp.cache(false);

/**
 * Most pixels an upload may decode to: 50 megapixels, about 8,660 × 5,770, above any phone
 * camera. A small file that claims to be huge (a "decompression bomb") is refused before it is
 * decoded in full.
 */
const MAX_INPUT_PIXELS = 50_000_000;

/**
 * Photos decoded at once in this process. Decoding runs on libuv's small thread pool, which sign-in
 * hashing and DNS lookups share: a burst of uploads waits here instead of holding it all.
 */
const DECODE_SLOTS = 2;
/** Uploads that may wait for a slot; past that the server is busy (503). */
const DECODE_QUEUE = 8;

export const DECODER_BUSY = 'Photos are busy right now. Try again in a minute.';

/** Runs work in one of `slots` places, with at most `queue` waiting; past that, busy (503). */
function decodeSlots(slots: number, queue: number) {
  let decoding = 0;
  const waiting: (() => void)[] = [];
  return async function withSlot<T>(work: () => Promise<T>): Promise<T> {
    if (decoding >= slots) {
      if (waiting.length >= queue) throw new DomainError('UNAVAILABLE', DECODER_BUSY);
      await new Promise<void>((resolve) => waiting.push(resolve));
    } else {
      decoding += 1;
    }
    try {
      return await work();
    } finally {
      // The slot passes straight to the next one waiting, or is freed.
      const next = waiting.shift();
      if (next) next();
      else decoding -= 1;
    }
  };
}

const withDecodeSlot = decodeSlots(DECODE_SLOTS, DECODE_QUEUE);
/**
 * Link previews decode in a place of their own: anyone may ask for them, so crawlers never take
 * the slots owners' uploads need.
 */
const withPreviewSlot = decodeSlots(1, 4);

/** The stored copy's quality: small files, no visible loss on a trip page. */
const WEBP_QUALITY = 82;

export const NOT_A_PHOTO = 'Upload a JPEG, PNG or WebP photo.';

type UploadType = 'jpeg' | 'png' | 'webp';

/**
 * The file's type from its first bytes (ADR-0018 decision 3), never its name or the browser's
 * word for it. Only these three reach the decoder; SVG, HEIC, TIFF, GIF and others are refused
 * here, so the decoder never parses them.
 */
export function sniffImageType(bytes: Uint8Array): UploadType | null {
  const at = (offset: number, ...expected: number[]) =>
    expected.every((value, i) => bytes[offset + i] === value);
  if (at(0, 0xff, 0xd8, 0xff)) return 'jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  // "RIFF", a 4-byte size, then "WEBP".
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'webp';
  return null;
}

export interface CleanImage {
  body: Buffer;
  width: number;
  height: number;
}

/**
 * The stored copy of an upload (ADR-0018 decision 4): decoded, turned upright as the camera
 * recorded, at most IMAGE_MAX_EDGE pixels on its long side, and encoded afresh as WebP. Nothing of
 * the original is kept: no metadata (location, camera, comments) and nothing else hidden in the
 * file. An animated image keeps its first frame.
 *
 * Refuses, as BAD_REQUEST with a message for the uploader: an empty or too large file, a type
 * other than JPEG, PNG or WebP by content, and a file that does not decode.
 */
export async function cleanImage(upload: Uint8Array): Promise<CleanImage> {
  if (upload.byteLength === 0) throw new DomainError('BAD_REQUEST', NOT_A_PHOTO);
  if (upload.byteLength > IMAGE_UPLOAD_MAX_BYTES) {
    throw new DomainError('BAD_REQUEST', 'The photo is larger than 10 MB.');
  }
  const type = sniffImageType(upload);
  if (!type) throw new DomainError('BAD_REQUEST', NOT_A_PHOTO);
  return withDecodeSlot(() => encode(upload, type));
}

async function encode(upload: Uint8Array, type: UploadType): Promise<CleanImage> {
  const options = { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error', animated: false } as const;
  try {
    // The decoder chooses its loader from the content: it must read the file as the type its
    // first bytes named, or the file is not what it claims.
    const { format } = await sharp(upload, options).metadata();
    if (format !== type) throw new DomainError('BAD_REQUEST', NOT_A_PHOTO);
    const { data, info } = await sharp(upload, options)
      .rotate()
      .resize({
        width: IMAGE_MAX_EDGE,
        height: IMAGE_MAX_EDGE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer({ resolveWithObject: true });
    return { body: data, width: info.width, height: info.height };
  } catch (err) {
    if (err instanceof DomainError) throw err;
    // A broken, truncated or oversized image. The decoder's message stays out of the answer.
    throw new DomainError('BAD_REQUEST', 'This photo could not be read. Try another file.');
  }
}

/**
 * The size link previews use (Facebook, Messenger and others): 1.91 to 1. Facebook takes JPEG,
 * PNG or GIF there, not WebP, so the stored copy is turned into a JPEG for it.
 */
export const SHARE_IMAGE_SIZE = { width: 1200, height: 630 } as const;

/** A stored image as a JPEG link preview, cropped to SHARE_IMAGE_SIZE from its centre. */
export function makeShareImage(stored: Uint8Array): Promise<Buffer> {
  return withPreviewSlot(() =>
    sharp(stored, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error', animated: false })
      .resize(SHARE_IMAGE_SIZE.width, SHARE_IMAGE_SIZE.height, { fit: 'cover' })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 80 })
      .toBuffer(),
  );
}
