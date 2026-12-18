'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** How often the operator pages fetch their data again (owner request, 2026-12-18). */
export const AUTO_REFRESH_MS = 30_000;
/** A refresh waits this long after the member last typed, clicked or scrolled. */
export const IDLE_BEFORE_REFRESH_MS = 10_000;

/** What the page is doing, read from the document when a refresh is due. */
export interface PageState {
  visible: boolean;
  online: boolean;
  /** Milliseconds since the member last typed, clicked, scrolled or touched. */
  idleMs: number;
  /** A text field, select or editable area has focus. */
  editing: boolean;
  /** A dialog, menu, popover list or select is open. */
  overlayOpen: boolean;
}

/**
 * Whether a refresh may run now: the tab is visible and online, and the member is not in the
 * middle of something. A refresh keeps unsaved form input, but waiting avoids moving what the
 * member is reading or using.
 */
export function mayRefresh(page: PageState): boolean {
  return (
    page.visible &&
    page.online &&
    page.idleMs >= IDLE_BEFORE_REFRESH_MS &&
    !page.editing &&
    !page.overlayOpen
  );
}

// Radix marks open dialogs, menus, popovers and selects with data-state="open".
const OPEN_OVERLAY =
  '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"]';

function readPage(lastActivity: number): PageState {
  const active = document.activeElement;
  return {
    visible: document.visibilityState === 'visible',
    online: navigator.onLine,
    idleMs: Date.now() - lastActivity,
    editing:
      active instanceof HTMLElement &&
      (active.isContentEditable || active.matches('input, textarea, select, [role="combobox"]')),
    overlayOpen: document.querySelector(OPEN_OVERLAY) !== null,
  };
}

/**
 * Fetches the signed-in pages' data again every 30 seconds while the tab is visible: new guest
 * bookings and requests, the requests badge and the Overview's figures appear without a reload.
 * The server renders again; client state, such as an unsaved form, stays. Coming back to the tab
 * after a while refreshes at once.
 */
export function AutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    let lastActivity = 0;
    let lastRefresh = Date.now();
    const markActivity = () => {
      lastActivity = Date.now();
    };
    const tryRefresh = () => {
      const now = Date.now();
      if (now - lastRefresh < AUTO_REFRESH_MS) return;
      if (!mayRefresh(readPage(lastActivity))) return;
      lastRefresh = now;
      router.refresh();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') tryRefresh();
    };
    const events = ['keydown', 'pointerdown', 'wheel', 'touchstart'] as const;
    for (const name of events) window.addEventListener(name, markActivity, { passive: true });
    document.addEventListener('visibilitychange', onVisible);
    // Checks often, refreshes at most every 30 seconds, so a refresh waits only as long as needed.
    const timer = window.setInterval(tryRefresh, 5_000);
    return () => {
      for (const name of events) window.removeEventListener(name, markActivity);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [router]);
  return null;
}
