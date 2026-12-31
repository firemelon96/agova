import {
  VIDEO_HEIGHT,
  VIDEO_MAX_BYTES,
  VIDEO_MAX_DURATION_MS,
  VIDEO_WIDTH,
} from '@agova/validation';
import { DomainError } from '../http';

// Checks a highlight video without decoding it (ADR-0018 decision 9). The owner's browser converts
// every clip to one exact form, so this accepts that form only: an MP4 with one upright H.264
// picture track and nothing else. Phones write location, device and comments in boxes that are not
// on the list, and sound in a second track: both are refused, not removed.

export const NOT_OUR_VIDEO =
  'This video could not be read. Choose it again, so it is prepared for your page.';
export const VIDEO_TOO_LONG = 'The video is longer than 30 seconds.';
export const VIDEO_WRONG_SHAPE = 'The video must be portrait, 720 by 1280.';

/** Every box a video may hold, by the box it sits in. Any other box refuses the file. */
const ALLOWED: Record<string, readonly string[]> = {
  '': ['ftyp', 'moov', 'mdat'],
  moov: ['mvhd', 'trak'],
  trak: ['tkhd', 'edts', 'mdia'],
  edts: ['elst'],
  mdia: ['mdhd', 'hdlr', 'minf'],
  minf: ['vmhd', 'dinf', 'stbl'],
  dinf: ['dref'],
  stbl: ['stsd', 'stts', 'ctts', 'cslg', 'stsc', 'stsz', 'stco', 'stss'],
  avc1: ['avcC', 'colr', 'pasp', 'btrt'],
};

/** The most each small box may hold, so none has room for something else. */
const MAX_CONTENT: Record<string, number> = {
  ftyp: 64,
  elst: 32,
  hdlr: 64,
  vmhd: 12,
  dref: 20,
  cslg: 24,
  avcC: 256,
  colr: 19,
  pasp: 8,
  btrt: 12,
};
/** The one source a video may name: this file itself. */
const SELF_REFERENCE = '00000000000000010000000c75726c2000000001';

/** 30.5 seconds at 60 frames a second, and a little over. */
const MAX_SAMPLES = 2000;
/** Everything but the picture data: about 5 KB for a full-length video. */
const MAX_INDEX_BYTES = 128 * 1024;
/** The fixed fields of an avc1 sample entry, before the boxes inside it. */
const AVC1_FIELDS_BYTES = 78;
/** H.264 units: slices (1, 5), encoder notes (6), settings (7, 8), delimiters (9), filler (12). */
const NAL_TYPES = new Set([1, 5, 6, 7, 8, 9, 12]);

class Refused extends Error {}

function need(condition: boolean): asserts condition {
  if (!condition) throw new Refused();
}

interface Box {
  type: string;
  /** The box's content, without its size and type. */
  start: number;
  end: number;
}

/** The boxes between two offsets, which must fill the space exactly and all be on the list. */
function boxes(bytes: Buffer, parent: string, start: number, end: number): Box[] {
  const allowed = ALLOWED[parent] ?? [];
  const found: Box[] = [];
  let at = start;
  while (at < end) {
    need(end - at >= 8);
    const size = bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    // Sizes 0 ("to the end") and 1 (64-bit) are never needed at 10 MB.
    need(size >= 8 && at + size <= end && allowed.includes(type));
    need(size - 8 <= (MAX_CONTENT[type] ?? Infinity));
    // Each box once: a second track, or a second data box, is something else.
    need(!found.some((box) => box.type === type));
    found.push({ type, start: at + 8, end: at + size });
    at += size;
  }
  return found;
}

function one(list: Box[], type: string): Box {
  const box = list.find((b) => b.type === type);
  need(box !== undefined);
  return box;
}

/** A table box: version and flags, a count, then `count` rows of `width` bytes, and no more. */
function table(bytes: Buffer, box: Box, width: number): { count: number; at: number } {
  const count = bytes.readUInt32BE(box.start + 4);
  need(count <= MAX_SAMPLES && box.start + 8 + count * width === box.end);
  return { count, at: box.start + 8 };
}

/** Turned by the player, or mirrored, is not the shape it claims: only the plain matrix. */
function isUpright(bytes: Buffer, at: number): boolean {
  const plain = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];
  return plain.every((value, i) => bytes.readUInt32BE(at + i * 4) === value);
}

/** Each sample is H.264 units with their lengths, filling it exactly: not other data. */
function checkSample(bytes: Buffer, start: number, end: number): void {
  let at = start;
  while (at < end) {
    need(end - at > 4);
    const length = bytes.readUInt32BE(at);
    need(length > 0 && at + 4 + length <= end);
    need(NAL_TYPES.has((bytes[at + 4] ?? 0) & 0x1f));
    at += 4 + length;
  }
}

function read(bytes: Buffer): { durationMs: number } {
  const top = boxes(bytes, '', 0, bytes.byteLength);
  // The index before the pictures, so a video starts before it has all loaded.
  need(top.map((box) => box.type).join() === 'ftyp,moov,mdat');
  const [, moov, mdat] = top as [Box, Box, Box];
  need(mdat.start <= MAX_INDEX_BYTES);

  const movie = boxes(bytes, 'moov', moov.start, moov.end);
  const mvhd = one(movie, 'mvhd');
  // Version 0 of each header: 32-bit times, as written for anything this short.
  need(bytes[mvhd.start] === 0 && mvhd.end - mvhd.start === 100);
  need(isUpright(bytes, mvhd.start + 36));

  const track = one(movie, 'trak');
  const trak = boxes(bytes, 'trak', track.start, track.end);
  const tkhd = one(trak, 'tkhd');
  need(bytes[tkhd.start] === 0 && tkhd.end - tkhd.start === 84);
  need(isUpright(bytes, tkhd.start + 40));

  const media = one(trak, 'mdia');
  const mdia = boxes(bytes, 'mdia', media.start, media.end);
  const hdlr = one(mdia, 'hdlr');
  need(bytes.toString('latin1', hdlr.start + 8, hdlr.start + 12) === 'vide');
  const mdhd = one(mdia, 'mdhd');
  need(bytes[mdhd.start] === 0 && mdhd.end - mdhd.start === 24);
  const timescale = bytes.readUInt32BE(mdhd.start + 12);
  need(timescale > 0);

  const info = one(mdia, 'minf');
  const minf = boxes(bytes, 'minf', info.start, info.end);
  const dinf = one(minf, 'dinf');
  const dref = one(boxes(bytes, 'dinf', dinf.start, dinf.end), 'dref');
  need(bytes.toString('hex', dref.start, dref.end) === SELF_REFERENCE);
  const index = one(minf, 'stbl');
  const stbl = boxes(bytes, 'stbl', index.start, index.end);

  // One description: H.264, at exactly our size.
  const stsd = one(stbl, 'stsd');
  need(bytes.readUInt32BE(stsd.start + 4) === 1);
  const entry = stsd.start + 8;
  need(entry + bytes.readUInt32BE(entry) === stsd.end);
  need(bytes.toString('latin1', entry + 4, entry + 8) === 'avc1');
  const fields = entry + 8;
  need(fields + AVC1_FIELDS_BYTES <= stsd.end);
  const inside = boxes(bytes, 'avc1', fields + AVC1_FIELDS_BYTES, stsd.end);
  const avcC = one(inside, 'avcC');
  // The low two bits: how long each unit's length is, less one. Always 4 bytes.
  need(((bytes[avcC.start + 4] ?? 0) & 3) === 3);
  const width = bytes.readUInt16BE(fields + 24);
  const height = bytes.readUInt16BE(fields + 26);
  const shownWidth = bytes.readUInt32BE(tkhd.start + 76) / 0x10000;
  const shownHeight = bytes.readUInt32BE(tkhd.start + 80) / 0x10000;
  if (
    width !== VIDEO_WIDTH ||
    height !== VIDEO_HEIGHT ||
    shownWidth !== VIDEO_WIDTH ||
    shownHeight !== VIDEO_HEIGHT
  ) {
    throw new DomainError('BAD_REQUEST', VIDEO_WRONG_SHAPE);
  }

  // The length from the frames themselves, not from what a header says.
  const stts = one(stbl, 'stts');
  const times = table(bytes, stts, 8);
  let timed = 0;
  let ticks = 0;
  for (let i = 0; i < times.count; i += 1) {
    const frames = bytes.readUInt32BE(times.at + i * 8);
    timed += frames;
    ticks += frames * bytes.readUInt32BE(times.at + i * 8 + 4);
  }
  const durationMs = Math.round((ticks / timescale) * 1000);
  need(durationMs > 0);
  // Nor may a header, a shift of a frame's time or a list of edits make it play for longer.
  const movieScale = bytes.readUInt32BE(mvhd.start + 12);
  need(movieScale > 0);
  const lengths = [
    durationMs,
    (bytes.readUInt32BE(mvhd.start + 16) / movieScale) * 1000,
    (bytes.readUInt32BE(tkhd.start + 20) / movieScale) * 1000,
    (bytes.readUInt32BE(mdhd.start + 16) / timescale) * 1000,
  ];
  const ctts = stbl.find((box) => box.type === 'ctts');
  if (ctts) {
    const shifts = table(bytes, ctts, 8);
    for (let i = 0; i < shifts.count; i += 1) {
      // Frames are reordered within a second at most.
      need(Math.abs(bytes.readInt32BE(shifts.at + i * 8 + 4)) <= timescale);
    }
  }
  const edts = trak.find((box) => box.type === 'edts');
  if (edts) {
    const edits = table(bytes, one(boxes(bytes, 'edts', edts.start, edts.end), 'elst'), 12);
    need(bytes[edits.at - 8] === 0);
    let edited = 0;
    for (let i = 0; i < edits.count; i += 1) {
      edited += bytes.readUInt32BE(edits.at + i * 12);
      need(bytes.readUInt32BE(edits.at + i * 12 + 8) === 0x10000);
    }
    lengths.push((edited / movieScale) * 1000);
  }
  if (lengths.some((ms) => ms > VIDEO_MAX_DURATION_MS)) {
    throw new DomainError('BAD_REQUEST', VIDEO_TOO_LONG);
  }

  // Every frame's place and size. Together they are the data box exactly: nothing between, before
  // or after them.
  const stsz = one(stbl, 'stsz');
  need(bytes.readUInt32BE(stsz.start + 4) === 0);
  const samples = bytes.readUInt32BE(stsz.start + 8);
  need(samples > 0 && samples <= MAX_SAMPLES && samples === timed);
  need(stsz.start + 12 + samples * 4 === stsz.end);
  const chunks = table(bytes, one(stbl, 'stco'), 4);
  const runs = table(bytes, one(stbl, 'stsc'), 12);
  need(runs.count > 0 && bytes.readUInt32BE(runs.at) === 1);
  let at = mdat.start;
  let sample = 0;
  let run = 0;
  for (let chunk = 0; chunk < chunks.count; chunk += 1) {
    need(bytes.readUInt32BE(chunks.at + chunk * 4) === at);
    if (run + 1 < runs.count && bytes.readUInt32BE(runs.at + (run + 1) * 12) === chunk + 1) {
      run += 1;
    }
    const inChunk = bytes.readUInt32BE(runs.at + run * 12 + 4);
    need(inChunk > 0 && sample + inChunk <= samples);
    for (let i = 0; i < inChunk; i += 1) {
      const end = at + bytes.readUInt32BE(stsz.start + 12 + sample * 4);
      need(end > at && end <= mdat.end);
      checkSample(bytes, at, end);
      at = end;
      sample += 1;
    }
  }
  need(run === runs.count - 1 && sample === samples && at === mdat.end);
  return { durationMs };
}

/**
 * Checks an uploaded highlight video and answers its length. Refuses, as BAD_REQUEST with a
 * message for the uploader, anything but the form the browser prepares: MP4 with its index first,
 * one H.264 track of 720 x 1280, at most 30 seconds, no sound, no place for location or other
 * metadata. The pictures are not decoded: notes an encoder leaves inside them are let through.
 */
export function checkVideo(upload: Uint8Array): { durationMs: number } {
  if (upload.byteLength > VIDEO_MAX_BYTES) {
    throw new DomainError('BAD_REQUEST', 'The video is larger than 10 MB.');
  }
  try {
    return read(Buffer.from(upload.buffer, upload.byteOffset, upload.byteLength));
  } catch (err) {
    if (err instanceof DomainError) throw err;
    // Refused above, or a read past the end of a cut-off file.
    if (err instanceof Refused || err instanceof RangeError) {
      throw new DomainError('BAD_REQUEST', NOT_OUR_VIDEO);
    }
    throw err;
  }
}
