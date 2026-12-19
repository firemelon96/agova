// Light and dark themes (owner decision 2026-12-20, docs/design-system.md "Themes"). The choice is
// kept in this browser only, as a cookie; without one the device's setting is followed. A
// business's own pages (its booking page and website, the widget) always stay light: guests see
// the business's design, not the operator's preference.

export const THEME_COOKIE = 'kumpas-theme';
export const THEME_CHOICES = ['light', 'dark', 'system'] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];

/** A year, in seconds. */
const COOKIE_MAX_AGE = 365 * 24 * 60 * 60;

/** The stored choice; anything else (no cookie, an old or edited value) means "system". */
export function parseThemeChoice(value: string | undefined | null): ThemeChoice {
  return THEME_CHOICES.find((choice) => choice === value) ?? 'system';
}

/**
 * Pages that always show the light theme: a business's booking page and website (/b/...), the
 * booking widget (/embed/...), the owner's preview of the website, and the design-system page,
 * which shows both themes side by side.
 */
export function isLightOnlyPath(pathname: string): boolean {
  return (
    pathname === '/b' ||
    pathname.startsWith('/b/') ||
    pathname === '/embed' ||
    pathname.startsWith('/embed/') ||
    pathname === '/design-system' ||
    /^\/o\/[^/]+\/website\/preview(\/|$)/.test(pathname)
  );
}

/** Whether the page shows dark: the choice, or the device's setting for "system". */
export function isDark(choice: ThemeChoice, pathname: string, deviceDark: boolean): boolean {
  if (isLightOnlyPath(pathname)) return false;
  return choice === 'dark' || (choice === 'system' && deviceDark);
}

/** Sets the theme on <html>: the `dark` class, and color-scheme for the browser's own controls. */
export function applyTheme(root: HTMLElement, dark: boolean): void {
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
}

/** The Set-Cookie value for a choice (read by the server and the head script, so not httpOnly). */
export function themeCookie(choice: ThemeChoice, secure: boolean): string {
  return `${THEME_COOKIE}=${choice}; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax${secure ? '; Secure' : ''}`;
}

/**
 * Runs in <head> before the page is painted, so a dark page never flashes light. It repeats
 * isLightOnlyPath and isDark (kept in step by the tests), as nothing else has loaded yet.
 */
export const THEME_SCRIPT = `(function(){try{var m=document.cookie.match(/(?:^|; )${THEME_COOKIE}=(light|dark|system)/);var c=m?m[1]:'system';var p=location.pathname;var l=/^\\/(b|embed)(\\/|$)/.test(p)||p==='/design-system'||/^\\/o\\/[^/]+\\/website\\/preview(\\/|$)/.test(p);var d=!l&&(c==='dark'||(c==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches));var r=document.documentElement;r.classList.toggle('dark',d);r.style.colorScheme=d?'dark':'light';}catch(e){}})();`;
