'use client';

import { Check, Copy } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { bookButtonSnippet, publicBase } from '@/lib/public-paths';

const noSubscription = () => () => undefined;

function CopyButton({ text, label }: { text: string; label: string }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
        {status === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        {label}
      </Button>
      <span role="status" className="text-sm text-muted-foreground">
        {status === 'copied'
          ? 'Copied.'
          : status === 'failed'
            ? 'Copy failed: select it and copy.'
            : ''}
      </span>
    </div>
  );
}

/**
 * One trip's Book button for the business's own website, and its link to share on social media
 * (ADR-0006). The origin is the browser's own, as for the public page link: the address the
 * member is using Kumpas at. Before hydration only the paths show.
 */
export function BookButtonSnippet({ slug, serviceId }: { slug: string; serviceId: string }) {
  const origin = useSyncExternalStore(
    noSubscription,
    () => window.location.origin,
    () => '',
  );
  const tripUrl = `${origin}${publicBase(slug, 'page')}/services/${serviceId}`;
  const snippet = bookButtonSnippet(origin, tripUrl);
  return (
    <div className="grid gap-5">
      <div className="grid gap-2">
        <h4 className="text-sm font-medium">On your website</h4>
        <p className="text-sm text-muted-foreground">
          Paste this where your Book button goes. Guests book and pay without leaving your site. The
          script line is needed once per page, even with several buttons. You can change the
          button&apos;s words and style.
        </p>
        <pre
          className="overflow-x-auto rounded-lg border bg-muted p-3 text-xs leading-5"
          data-testid="book-button-snippet"
        >
          <code>{snippet}</code>
        </pre>
        <CopyButton text={snippet} label="Copy code" />
      </div>
      <div className="grid gap-2">
        <h4 className="text-sm font-medium">On social media and in messages</h4>
        <p className="text-sm text-muted-foreground">
          Share this link: it opens this trip&apos;s booking page.
        </p>
        <p
          className="rounded-lg border bg-muted px-3 py-2 font-mono text-xs break-all"
          data-testid="trip-link"
        >
          {tripUrl}
        </p>
        <CopyButton text={tripUrl} label="Copy link" />
      </div>
    </div>
  );
}
