'use client';

import { useEffect, useState } from 'react';

export type Load<T> =
  { state: 'loading' } | { state: 'error'; message?: string } | { state: 'ok'; data: T };

/** The API's refusal, to show as it is worded. */
export class LoadRefused extends Error {}

/** Loads what `key` names; null loads nothing. A LoadRefused's message is shown. */
export function useLoad<T>(key: string | null, load: () => Promise<T>): Load<T> {
  const [result, setResult] = useState<{ key: string; load: Load<T> } | null>(null);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    void (async () => {
      let next: Load<T>;
      try {
        next = { state: 'ok', data: await load() };
      } catch (err) {
        next = { state: 'error', message: err instanceof LoadRefused ? err.message : undefined };
      }
      if (live) setResult({ key, load: next });
    })();
    return () => {
      live = false;
    };
    // The key names everything `load` reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return key !== null && result?.key === key ? result.load : { state: 'loading' };
}
