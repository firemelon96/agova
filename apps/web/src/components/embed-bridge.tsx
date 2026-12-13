'use client';

import type { BookingStatus } from '@agova/validation';
import { useEffect, useSyncExternalStore } from 'react';
import { Notice } from '@/components/notice';

// The booking widget's side of the conversation with the business's page (ADR-0006 decision 3).
// embed.js, on the business's page, opens these pages in an iframe. Messages go to any origin,
// since the widget works on any site: they carry only a type and a booking status, never guest
// details or the booking link's token. The business's name is public: it is on its booking page.

export type EmbedMessage =
  | { source: 'kumpas'; type: 'close' }
  | { source: 'kumpas'; type: 'booked'; status: BookingStatus }
  | { source: 'kumpas'; type: 'title'; title: string };

const noSubscription = () => () => undefined;

function framed(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    // A cross-origin parent can make reading `top` throw: that is a frame too.
    return true;
  }
}

/** Whether this page is shown inside the widget's frame; false on the server. */
function useFramed(): boolean {
  return useSyncExternalStore(noSubscription, framed, () => false);
}

function tell(message: EmbedMessage): void {
  if (framed()) window.parent.postMessage(message, '*');
}

/** Esc inside the frame closes the widget, as it does on the business's page. */
export function EmbedKeys() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // A dialog or popover inside the page handles its own Esc first.
      if (event.key === 'Escape' && !event.defaultPrevented)
        tell({ source: 'kumpas', type: 'close' });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return null;
}

/** Tells the business's page a booking was made, and again each time its status changes. */
export function EmbedBookingBridge({ status }: { status: BookingStatus }) {
  useEffect(() => {
    tell({ source: 'kumpas', type: 'booked', status });
  }, [status]);
  return null;
}

/**
 * Who the guest is booking with. In the widget, embed.js shows it in the window's top bar, beside
 * its close button; in a tab of its own (the return from paying), it shows on the page.
 */
export function EmbedBusinessName({ name }: { name: string }) {
  // Unknown on the server (null): nothing shows until the browser knows, so the line never
  // flashes inside the widget.
  const isFramed = useSyncExternalStore(noSubscription, framed, () => null);
  useEffect(() => {
    tell({ source: 'kumpas', type: 'title', title: name });
  }, [name]);
  if (isFramed !== false) return null;
  return (
    <p className="border-b pb-3 text-sm font-medium break-words text-muted-foreground">{name}</p>
  );
}

/**
 * The widget's booking page opened in its own tab: where PayMongo sends the guest back after
 * paying (ADR-0006 decision 5). Says the tab can be closed: the widget on the business's site
 * updates by itself.
 */
export function OpenedFromWidget({ businessName }: { businessName: string }) {
  if (useFramed()) return null;
  return (
    <Notice tone="info">
      <span data-testid="close-this-tab">
        You can close this tab and go back to the website you booked on. Your booking with{' '}
        {businessName} updates there by itself.
      </span>
    </Notice>
  );
}
