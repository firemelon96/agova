import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { cleanImage, NOT_A_PHOTO, sniffImageType } from '../../src/media/images';

/** A plain photo of `width` × `height` in `format`, made here so no fixture file is needed. */
function photo(width: number, height: number, format: 'jpeg' | 'png' | 'webp' | 'gif' | 'tiff') {
  return sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 120, b: 40 } },
  })
    .toFormat(format)
    .toBuffer();
}

/** A JPEG carrying camera metadata with a GPS location, as phones write it. */
function photoWithLocation() {
  return sharp({ create: { width: 800, height: 600, channels: 3, background: '#3a7' } })
    .jpeg()
    .withExif({
      IFD0: { Make: 'PhoneMaker', Model: 'Phone 15', Copyright: 'Ana Reyes' },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '11/1 10/1 0/1',
        GPSLongitudeRef: 'E',
        GPSLongitude: '119/1 23/1 0/1',
      },
    })
    .toBuffer();
}

describe('sniffImageType', () => {
  it('knows JPEG, PNG and WebP by their first bytes', async () => {
    expect(sniffImageType(await photo(4, 4, 'jpeg'))).toBe('jpeg');
    expect(sniffImageType(await photo(4, 4, 'png'))).toBe('png');
    expect(sniffImageType(await photo(4, 4, 'webp'))).toBe('webp');
  });

  it('refuses everything else, whatever it is called', async () => {
    expect(sniffImageType(await photo(4, 4, 'gif'))).toBeNull();
    expect(sniffImageType(await photo(4, 4, 'tiff'))).toBeNull();
    expect(sniffImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffImageType(Buffer.from('%PDF-1.7'))).toBeNull();
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });
});

describe('cleanImage', () => {
  it('stores a WebP copy no larger than 2,000 px on its long side', async () => {
    const clean = await cleanImage(await photo(4000, 3000, 'jpeg'));
    expect({ width: clean.width, height: clean.height }).toEqual({ width: 2000, height: 1500 });
    const meta = await sharp(clean.body).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 2000, height: 1500 });
  });

  it('keeps a small photo its size', async () => {
    const clean = await cleanImage(await photo(640, 480, 'png'));
    expect({ width: clean.width, height: clean.height }).toEqual({ width: 640, height: 480 });
  });

  it('keeps no metadata: no location, camera or owner', async () => {
    const original = await photoWithLocation();
    expect((await sharp(original).metadata()).exif).toBeDefined();
    const clean = await cleanImage(original);
    const meta = await sharp(clean.body).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    expect(clean.body.includes('PhoneMaker')).toBe(false);
    expect(clean.body.includes('Ana Reyes')).toBe(false);
  });

  it('refuses another type, even renamed or with a photo inside', async () => {
    await expect(cleanImage(await photo(10, 10, 'gif'))).rejects.toThrow(NOT_A_PHOTO);
    await expect(
      cleanImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>')),
    ).rejects.toThrow(NOT_A_PHOTO);
    // A script with a JPEG pasted after it does not start as a JPEG.
    const polyglot = Buffer.concat([
      Buffer.from('<script>x</script>'),
      await photo(10, 10, 'jpeg'),
    ]);
    await expect(cleanImage(polyglot)).rejects.toThrow(NOT_A_PHOTO);
  });

  it('refuses an empty, a truncated, and a too large file', async () => {
    await expect(cleanImage(new Uint8Array())).rejects.toThrow(NOT_A_PHOTO);
    const jpeg = await photo(400, 300, 'jpeg');
    await expect(cleanImage(jpeg.subarray(0, 200))).rejects.toThrow('could not be read');
    const tooLarge = new Uint8Array(10 * 1024 * 1024 + 1);
    tooLarge.set(jpeg.subarray(0, 3));
    await expect(cleanImage(tooLarge)).rejects.toThrow('larger than 10 MB');
  });

  it('refuses a small file that decodes to too many pixels', async () => {
    // 10,000 × 10,000 of one colour compresses to almost nothing; decoded it is 100 megapixels.
    const bomb = await sharp({
      create: { width: 10_000, height: 10_000, channels: 3, background: '#000' },
      limitInputPixels: false,
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(bomb.byteLength).toBeLessThan(10 * 1024 * 1024);
    await expect(cleanImage(bomb)).rejects.toThrow('could not be read');
  });
});
