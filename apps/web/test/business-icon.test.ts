import { describe, expect, it } from 'vitest';
import { businessIcons } from '../src/lib/business-icon';

describe('businessIcons', () => {
  it("uses the business's logo for the tab and home-screen icons", () => {
    const logo = { id: 'a', url: 'https://media.example.test/i/a.webp', width: 256, height: 256 };
    expect(businessIcons(logo)).toEqual({
      icon: [{ url: logo.url }],
      apple: [{ url: logo.url }],
    });
  });

  it("keeps Kumpas's icons without a logo", () => {
    expect(businessIcons(null)).toBeUndefined();
    expect(businessIcons(undefined)).toBeUndefined();
  });
});
