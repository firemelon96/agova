import { readFileSync } from 'node:fs';
import { DomainError } from '../../src/http';
import { checkVideo, NOT_OUR_VIDEO, VIDEO_TOO_LONG, VIDEO_WRONG_SHAPE } from '../../src/media/mp4';
import { describe, expect, it } from 'vitest';

// highlight.mp4 is what the owner's browser makes of phone-clip.mp4, a clip as a phone writes it:
// turned by a note to the player, with sound, and with the place it was filmed.
const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url));
const good = fixture('highlight.mp4');

/** Where a box starts (its size field), found by its type. */
const boxAt = (bytes: Buffer, type: string) => {
  const at = bytes.indexOf(type, 0, 'latin1');
  if (at < 0) throw new Error(`No ${type} box`);
  return at - 4;
};
const box = (type: string, body: Buffer) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.byteLength);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
};
const changed = (edit: (bytes: Buffer) => void) => {
  const copy = Buffer.from(good);
  edit(copy);
  return copy;
};
/** A box added at the end of moov, with every size and offset put right: a well-formed MP4. */
function withInMovie(extra: Buffer): Buffer {
  const moov = boxAt(good, 'moov');
  const end = moov + good.readUInt32BE(moov);
  const out = Buffer.concat([good.subarray(0, end), extra, good.subarray(end)]);
  out.writeUInt32BE(good.readUInt32BE(moov) + extra.byteLength, moov);
  const stco = boxAt(out, 'stco');
  for (let i = 0; i < out.readUInt32BE(stco + 12); i += 1) {
    const at = stco + 16 + i * 4;
    out.writeUInt32BE(out.readUInt32BE(at) + extra.byteLength, at);
  }
  return out;
}
/** Boxes added just before another, with the sizes around them and every offset put right. */
function within(before: string, extra: Buffer, parents: string[]): Buffer {
  const at = boxAt(good, before);
  const out = Buffer.concat([good.subarray(0, at), extra, good.subarray(at)]);
  for (const parent of parents) {
    const start = boxAt(out, parent);
    out.writeUInt32BE(out.readUInt32BE(start) + extra.byteLength, start);
  }
  const stco = boxAt(out, 'stco');
  for (let i = 0; i < out.readUInt32BE(stco + 12); i += 1) {
    const offset = stco + 16 + i * 4;
    out.writeUInt32BE(out.readUInt32BE(offset) + extra.byteLength, offset);
  }
  return out;
}
const refusal = (bytes: Uint8Array) => {
  try {
    checkVideo(bytes);
  } catch (err) {
    expect(err).toBeInstanceOf(DomainError);
    return (err as DomainError).message;
  }
  return null;
};

describe('checkVideo', () => {
  it('accepts what the browser prepares, and reads its length from the frames', () => {
    expect(checkVideo(good)).toEqual({ durationMs: 2000 });
  });

  it('refuses a clip straight from a phone', () => {
    expect(refusal(fixture('phone-clip.mp4'))).toBe(NOT_OUR_VIDEO);
  });

  it('refuses a place or any other note beside the video', () => {
    const place = box('©xyz', Buffer.from('\0\x15\0\0+11.1950+119.4070/', 'latin1'));
    for (const extra of [
      box('udta', place),
      box('meta', Buffer.alloc(12)),
      box('uuid', Buffer.alloc(24)),
      box('free', Buffer.from('hello')),
      box('mvex', Buffer.alloc(8)),
    ]) {
      expect(refusal(withInMovie(extra)), extra.toString('latin1', 4, 8)).toBe(NOT_OUR_VIDEO);
    }
  });

  it('refuses a second track, such as sound', () => {
    const trak = boxAt(good, 'trak');
    const copy = good.subarray(trak, trak + good.readUInt32BE(trak));
    expect(refusal(withInMovie(copy))).toBe(NOT_OUR_VIDEO);
  });

  it('refuses anything hidden after, or among, the pictures', () => {
    expect(refusal(Buffer.concat([good, box('free', Buffer.from('x'))]))).toBe(NOT_OUR_VIDEO);
    expect(refusal(Buffer.concat([good, Buffer.from('trailing')]))).toBe(NOT_OUR_VIDEO);
    // Bytes inside the data box that no frame uses.
    const slack = Buffer.concat([good, Buffer.from('hidden')]);
    const mdat = boxAt(slack, 'mdat');
    slack.writeUInt32BE(slack.readUInt32BE(mdat) + 6, mdat);
    expect(refusal(slack)).toBe(NOT_OUR_VIDEO);
    // Frames that are not H.264.
    const notFrames = changed((b) => b.fill(0xff, boxAt(b, 'mdat') + 8));
    expect(refusal(notFrames)).toBe(NOT_OUR_VIDEO);
  });

  it('refuses another shape, or one the player would turn', () => {
    const width = changed((b) => b.writeUInt16BE(1280, boxAt(b, 'stsd') + 16 + 8 + 24));
    expect(refusal(width)).toBe(VIDEO_WRONG_SHAPE);
    const shown = changed((b) => b.writeUInt32BE(1280 * 0x10000, boxAt(b, 'tkhd') + 8 + 76));
    expect(refusal(shown)).toBe(VIDEO_WRONG_SHAPE);
    const turned = changed((b) => {
      const matrix = boxAt(b, 'tkhd') + 8 + 40;
      [0, 0x10000, 0, 0xffff0000, 0].forEach((v, i) => b.writeUInt32BE(v, matrix + i * 4));
    });
    expect(refusal(turned)).toBe(NOT_OUR_VIDEO);
  });

  it('refuses a video longer than 30 seconds, whatever its header says', () => {
    // 60 frames, each 20 ticks of a 30th of a second: 40 seconds.
    const long = changed((b) => b.writeUInt32BE(20, boxAt(b, 'stts') + 20));
    expect(refusal(long)).toBe(VIDEO_TOO_LONG);
  });

  it('refuses headers or edits that would play it for longer', () => {
    for (const [type, at] of [
      ['mvhd', 16],
      ['tkhd', 20],
      ['mdhd', 16],
    ] as const) {
      const bytes = changed((b) => b.writeUInt32BE(0xfffffff0, boxAt(b, type) + 8 + at));
      expect(refusal(bytes), type).toBe(VIDEO_TOO_LONG);
    }
    const edit = (ticks: number) => {
      const elst = Buffer.alloc(20);
      elst.writeUInt32BE(1, 4);
      elst.writeUInt32BE(ticks, 8);
      elst.writeUInt32BE(0x10000, 16);
      return within('mdia', box('edts', box('elst', elst)), ['trak', 'moov']);
    };
    expect(refusal(edit(1000))).toBeNull();
    expect(refusal(edit(0xfffffff0))).toBe(VIDEO_TOO_LONG);
  });

  it('accepts frames stored out of order, as some browsers write them, within reason', () => {
    const reordered = (shift: number) => {
      const ctts = Buffer.alloc(16);
      ctts.writeUInt32BE(1, 4);
      ctts.writeUInt32BE(60, 8);
      ctts.writeInt32BE(shift, 12);
      const extra = Buffer.concat([box('ctts', ctts), box('cslg', Buffer.alloc(24))]);
      return within('stsc', extra, ['stbl', 'minf', 'mdia', 'trak', 'moov']);
    };
    expect(refusal(reordered(2))).toBeNull();
    expect(refusal(reordered(100_000))).toBe(NOT_OUR_VIDEO);
  });

  it('refuses pictures said to be kept elsewhere', () => {
    const elsewhere = changed((b) => b.writeUInt8(0, boxAt(b, 'dref') + 8 + 19));
    expect(refusal(elsewhere)).toBe(NOT_OUR_VIDEO);
  });

  it('refuses a cut-off, empty or other file without failing', () => {
    for (const bytes of [
      Buffer.alloc(0),
      Buffer.from('not a video'),
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0]),
    ]) {
      expect(refusal(bytes)).toBe(NOT_OUR_VIDEO);
    }
    for (let length = 1; length < good.byteLength; length += 97) {
      expect(refusal(good.subarray(0, length)), String(length)).toBe(NOT_OUR_VIDEO);
    }
  });

  it('never fails on damaged index bytes: a refusal or a video, nothing else', () => {
    const index = boxAt(good, 'mdat');
    for (let at = 0; at < index; at += 1) {
      for (const value of [0x00, 0x7f, 0xff]) {
        const bytes = changed((b) => {
          b[at] = value;
        });
        // refusal() throws on any error that is not a DomainError.
        refusal(bytes);
      }
    }
  });
});
