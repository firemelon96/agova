import { describe, expect, it } from 'vitest';
import {
  imageSchema,
  reorderServicePhotosSchema,
  SERVICE_PHOTOS_MAX,
  servicePhotosResponseSchema,
} from '../src/images';

const id = (n: number) => `019a0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const image = (n: number) => ({
  id: id(n),
  url: `https://media.example.test/${n}.webp`,
  width: 1600,
  height: 1067,
});

describe('imageSchema', () => {
  it('takes a stored image', () => {
    expect(imageSchema.parse(image(1))).toEqual(image(1));
  });

  it.each([
    ['a size past the stored copy', { width: 2001 }],
    ['no width', { width: 0 }],
    ['a url that is not one', { url: 'not a url' }],
  ])('refuses %s', (_name, change) => {
    expect(imageSchema.safeParse({ ...image(1), ...change }).success).toBe(false);
  });
});

describe('servicePhotosResponseSchema', () => {
  it(`takes up to ${SERVICE_PHOTOS_MAX} photos, not more`, () => {
    const photos = (count: number) => Array.from({ length: count }, (_, i) => image(i + 1));
    expect(servicePhotosResponseSchema.safeParse({ photos: photos(10) }).success).toBe(true);
    expect(servicePhotosResponseSchema.safeParse({ photos: photos(11) }).success).toBe(false);
  });
});

describe('reorderServicePhotosSchema', () => {
  it('takes the photos in a new order', () => {
    expect(reorderServicePhotosSchema.parse({ imageIds: [id(2), id(1)] })).toEqual({
      imageIds: [id(2), id(1)],
    });
  });

  it('refuses a photo twice', () => {
    const result = reorderServicePhotosSchema.safeParse({ imageIds: [id(1), id(1)] });
    expect(result.success).toBe(false);
  });

  it('refuses more than the most a trip can have, and ids that are not ids', () => {
    const many = Array.from({ length: 11 }, (_, i) => id(i + 1));
    expect(reorderServicePhotosSchema.safeParse({ imageIds: many }).success).toBe(false);
    expect(reorderServicePhotosSchema.safeParse({ imageIds: ['1'] }).success).toBe(false);
  });
});
