import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  isDark,
  isLightOnlyPath,
  parseThemeChoice,
  THEME_CHOICES,
  THEME_SCRIPT,
  themeCookie,
} from '../src/lib/theme';

const PATHS = [
  '/',
  '/pricing',
  '/sign-in',
  '/account',
  '/o/01a28846-46ce-75d2-ac01-3366bb358c05',
  '/o/01a28846-46ce-75d2-ac01-3366bb358c05/website',
  '/o/01a28846-46ce-75d2-ac01-3366bb358c05/website/preview',
  '/b/el-nido-tours',
  '/b/el-nido-tours/services/x',
  '/embed/b/el-nido-tours/book',
  '/design-system',
  '/bookings',
  '/embedded',
];

/** Runs the head script against a fake page and says whether it set dark. */
function scriptSetsDark(cookie: string, pathname: string, deviceDark: boolean): boolean {
  const classes = new Set<string>();
  const style: { colorScheme?: string } = {};
  runInNewContext(THEME_SCRIPT, {
    document: {
      cookie,
      documentElement: {
        style,
        classList: {
          toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)),
        },
      },
    },
    location: { pathname },
    window: { matchMedia: () => ({ matches: deviceDark }) },
  });
  expect(style.colorScheme).toBe(classes.has('dark') ? 'dark' : 'light');
  return classes.has('dark');
}

describe('theme', () => {
  it('reads a known choice and treats anything else as system', () => {
    expect(parseThemeChoice('dark')).toBe('dark');
    expect(parseThemeChoice('light')).toBe('light');
    for (const value of [undefined, null, '', 'DARK', 'blue']) {
      expect(parseThemeChoice(value)).toBe('system');
    }
  });

  it("keeps a business's own pages light", () => {
    expect(PATHS.filter(isLightOnlyPath)).toEqual([
      '/o/01a28846-46ce-75d2-ac01-3366bb358c05/website/preview',
      '/b/el-nido-tours',
      '/b/el-nido-tours/services/x',
      '/embed/b/el-nido-tours/book',
      '/design-system',
    ]);
  });

  it('follows the choice, and the device for system', () => {
    expect(isDark('dark', '/account', false)).toBe(true);
    expect(isDark('light', '/account', true)).toBe(false);
    expect(isDark('system', '/account', true)).toBe(true);
    expect(isDark('system', '/account', false)).toBe(false);
    expect(isDark('dark', '/b/el-nido-tours', true)).toBe(false);
  });

  it('runs the same rules in the head script as in the app', () => {
    for (const choice of THEME_CHOICES) {
      for (const pathname of PATHS) {
        for (const deviceDark of [true, false]) {
          const cookie = `other=1; kumpas-theme=${choice}; last=2`;
          expect(scriptSetsDark(cookie, pathname, deviceDark), `${choice} ${pathname}`).toBe(
            isDark(choice, pathname, deviceDark),
          );
        }
      }
    }
    // No cookie, or an unknown value: the device decides.
    expect(scriptSetsDark('', '/account', true)).toBe(true);
    expect(scriptSetsDark('kumpas-theme=blue', '/account', false)).toBe(false);
    expect(scriptSetsDark('my-kumpas-theme=dark', '/account', false)).toBe(false);
  });

  it('stores the choice for a year, secure over https', () => {
    expect(themeCookie('dark', true)).toBe(
      'kumpas-theme=dark; Path=/; Max-Age=31536000; SameSite=Lax; Secure',
    );
    expect(themeCookie('light', false)).not.toContain('Secure');
  });
});
