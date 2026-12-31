import { IMAGE_UPLOAD_MAX_BYTES } from '@agova/validation';
import busboy from 'busboy';
import type { Request } from 'express';
import { DomainError } from '../http';

/** The form field a photo comes in. */
export const PHOTO_FIELD = 'photo';

export const TOO_LARGE = 'The photo is larger than 10 MB.';

/** Room for the form's own lines around the file. */
const FORM_OVERHEAD_BYTES = 64 * 1024;

/**
 * Reads the one file of a multipart/form-data upload into memory (ADR-0018 decision 2). Refuses,
 * as a DomainError, a request that is not multipart, more than one file or any other field, and
 * a file over IMAGE_UPLOAD_MAX_BYTES: reading stops at the limit, so a larger body is never held
 * whole. A declared body over the limit is refused before it is read.
 */
export function readPhotoUpload(req: Request): Promise<Uint8Array> {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > IMAGE_UPLOAD_MAX_BYTES + FORM_OVERHEAD_BYTES) {
    return Promise.reject(new DomainError('BAD_REQUEST', TOO_LARGE));
  }
  let parser: busboy.Busboy;
  try {
    parser = busboy({
      headers: req.headers,
      // busboy signals a limit when the count reaches it: parts 2 lets a second part be seen and
      // refused, and the files and fields limits refuse it as it starts.
      limits: { files: 1, fields: 0, parts: 2, fileSize: IMAGE_UPLOAD_MAX_BYTES },
    });
  } catch {
    // Not multipart/form-data, or no boundary.
    return Promise.reject(new DomainError('BAD_REQUEST', 'Send the photo as a form upload.'));
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = false;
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
        chunks.length = 0;
        reject(new DomainError('BAD_REQUEST', message));
      });

    parser.on('file', (name, stream) => {
      // A body that ends inside a file fails on the file's own stream. Unheard, that error would
      // end the whole process, so listen before anything else.
      stream.on('error', () => refuse('The upload could not be read. Try again.'));
      if (name !== PHOTO_FIELD || received) {
        stream.resume();
        refuse('Send one photo.');
        return;
      }
      received = true;
      stream.on('data', (chunk: Buffer) => {
        if (!settled) chunks.push(chunk);
      });
      stream.on('limit', () => {
        stream.resume();
        refuse(TOO_LARGE);
      });
    });
    parser.on('field', () => refuse('Send one photo.'));
    parser.on('filesLimit', () => refuse('Send one photo.'));
    parser.on('fieldsLimit', () => refuse('Send one photo.'));
    parser.on('partsLimit', () => refuse('Send one photo.'));
    parser.on('error', () => refuse('The upload could not be read. Try again.'));
    parser.on('close', () => {
      if (!received) refuse('Choose a photo to upload.');
      else settle(() => resolve(new Uint8Array(Buffer.concat(chunks))));
    });
    // The sender went away before the upload ended: nothing to answer, but nothing left waiting.
    req.on('close', () => {
      if (!req.complete) refuse('The upload could not be read. Try again.');
    });
    req.pipe(parser);
  });
}
