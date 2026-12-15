'use client';

import { Check, Code, Copy } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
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
    <div className="grid items-start gap-6 md:grid-cols-2">
      <div className="grid min-w-0 gap-2">
        <h3 className="text-sm font-medium">On your website</h3>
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
      <div className="grid min-w-0 gap-2">
        <h3 className="text-sm font-medium">On social media and in messages</h3>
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

/**
 * The trip page's "Book button" (the ServiceDetail board, owner request 2026-12-15): the code and
 * the link in a dialog, opened from the page header while the trip is published. Every member may
 * share it (owner decision, 2026-12-07). Full screen on phones.
 */
export function BookButtonDialog({
  slug,
  serviceId,
  serviceName,
}: {
  slug: string | null;
  serviceId: string;
  serviceName: string;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" data-testid="book-button-open">
          <Code aria-hidden="true" />
          Book button
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-3xl max-sm:top-0 max-sm:left-0 max-sm:h-dvh max-sm:max-h-none max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0">
        <DialogHeader>
          <DialogTitle>Book button and link</DialogTitle>
          <DialogDescription>
            Let guests book {serviceName} from your website or a post. Shown while the trip is
            published.
          </DialogDescription>
        </DialogHeader>
        {slug ? (
          <BookButtonSnippet slug={slug} serviceId={serviceId} />
        ) : (
          <Notice tone="info">
            Your business has no public address yet. Ask the Kumpas team to set one.
          </Notice>
        )}
      </DialogContent>
    </Dialog>
  );
}
