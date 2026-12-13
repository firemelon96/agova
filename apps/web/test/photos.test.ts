import { describe, expect, it } from 'vitest';
import { isResizable, movePhoto, photoFileProblem } from '../src/lib/photos';

describe('photoFileProblem', () => {
  const file = (name: string, type: string, size = 1000) => ({ name, type, size });

  it('accepts JPEG, PNG and WebP up to 10 MB', () => {
    expect(photoFileProblem(file('a.jpg', 'image/jpeg'))).toBeNull();
    expect(photoFileProblem(file('a.png', 'image/png'))).toBeNull();
    expect(photoFileProblem(file('a.webp', 'image/webp', 10 * 1024 * 1024))).toBeNull();
  });

  it('says what to do with an iPhone HEIC photo', () => {
    expect(photoFileProblem(file('IMG_1.HEIC', ''))).toBe(
      'IMG_1.HEIC is an iPhone HEIC photo. Save it as JPEG, then upload it.',
    );
    expect(photoFileProblem(file('x', 'image/heif'))).toMatch(/HEIC/);
  });

  it('refuses other types and files over 10 MB', () => {
    expect(photoFileProblem(file('a.gif', 'image/gif'))).toBe(
      'a.gif is not a JPEG, PNG or WebP photo.',
    );
    expect(photoFileProblem(file('a.svg', 'image/svg+xml'))).toMatch(/not a JPEG/);
    expect(photoFileProblem(file('big.jpg', 'image/jpeg', 10 * 1024 * 1024 + 1))).toBe(
      'big.jpg is larger than 10 MB.',
    );
  });
});

describe('movePhoto', () => {
  it('moves one photo, leaving the list given unchanged', () => {
    const photos = ['a', 'b', 'c'];
    expect(movePhoto(photos, 0, 1)).toEqual(['b', 'a', 'c']);
    expect(movePhoto(photos, 2, 1)).toEqual(['a', 'c', 'b']);
    expect(photos).toEqual(['a', 'b', 'c']);
  });
});

describe('isResizable', () => {
  const media = 'https://media.example.com';
  it('resizes only photos from the bucket', () => {
    expect(isResizable(`${media}/i/abc.webp`, media)).toBe(true);
    expect(isResizable('http://localhost:3000/api/media/i/abc.webp', media)).toBe(false);
    expect(isResizable('https://media.example.com.evil.test/i/abc.webp', media)).toBe(false);
    expect(isResizable(`${media}/i/abc.webp`, undefined)).toBe(false);
  });
});
