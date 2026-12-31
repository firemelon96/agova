import { VIDEO_MAX_BYTES } from '@agova/validation';
import { describe, expect, it } from 'vitest';
import { clipProblem, smallerBitrate, videoSummary } from '../src/lib/highlight-video';

describe('clipProblem', () => {
  const upright = { width: 1080, height: 1920, seconds: 24 };

  it('accepts a portrait clip up to 30 seconds, whatever its exact shape', () => {
    expect(clipProblem(upright)).toBeNull();
    expect(clipProblem({ ...upright, seconds: 30.4 })).toBeNull();
    expect(clipProblem({ width: 1080, height: 1350, seconds: 5 })).toBeNull();
  });

  it('says what is wrong with a sideways, square or long clip', () => {
    expect(clipProblem({ width: 1920, height: 1080, seconds: 5 })?.title).toBe(
      'This video is sideways.',
    );
    expect(clipProblem({ width: 1080, height: 1080, seconds: 5 })?.title).toBe(
      'This video is square.',
    );
    expect(clipProblem({ ...upright, seconds: 45.2 })).toEqual({
      title: 'This video is 45 seconds long.',
      detail: 'Trim it to 30 seconds or less, then choose it again.',
    });
  });
});

describe('videoSummary', () => {
  it('gives the length and size in words', () => {
    expect(videoSummary({ durationMs: 24_000, bytes: 6.2 * 1024 * 1024 })).toBe(
      '24 seconds, 6.2 MB',
    );
    expect(videoSummary({ durationMs: 900, bytes: 2000 })).toBe('1 second, 0.1 MB');
  });
});

describe('smallerBitrate', () => {
  it('aims below the limit for a clip that came out over it', () => {
    const next = smallerBitrate(2_000_000, VIDEO_MAX_BYTES * 1.5);
    expect(next).toBeLessThan(2_000_000 / 1.5);
    expect(next).toBeGreaterThan(1_000_000);
  });
});
