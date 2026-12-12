'use client';

import { toast } from 'sonner';
import { toastText } from './toast-text';

// Toasts (ADR-0016, conventions on the wireframes canvas): short confirmations after something
// finished on the server, never on click. Success and info close after 4 seconds; warnings and
// errors stay until closed. Field mistakes stay inline beside the field; an error toast is only
// for a failure the form cannot show (network, server), and the form keeps what was typed.

interface Action {
  label: string;
  onClick: () => void;
}

const STAYS = Infinity;

function show(
  kind: 'success' | 'info' | 'warning' | 'error',
  message: string,
  action?: Action,
): void {
  const { title, description } = toastText(message);
  toast[kind](title, {
    description,
    action,
    ...(kind === 'warning' || kind === 'error' ? { duration: STAYS } : {}),
  });
}

export const notify = {
  /** Only after the API answered OK. */
  success: (message: string, action?: Action) => show('success', message, action),
  /** A change made elsewhere that affects this screen. */
  info: (message: string, action?: Action) => show('info', message, action),
  /** Something done that needs attention. */
  warning: (message: string, action?: Action) => show('warning', message, action),
  /** A failure the form cannot show beside a field. */
  error: (message: string, action?: Action) => show('error', message, action),
  /** The request never reached the API, or no answer came back. */
  networkError: () =>
    show(
      'error',
      'Could not reach Kumpas. Check your connection and try again. What you entered is still here.',
    ),
};
