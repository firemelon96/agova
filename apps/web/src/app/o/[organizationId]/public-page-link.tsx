'use client';

import { Check, Copy, ExternalLink, Share2 } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';

const noSubscription = () => () => undefined;

/**
 * The public booking page's full address, to open, copy or share (owner decision, 2026-12-07:
 * every member may share it; only the operator changes it). The origin is the browser's own, so
 * the address is the one the member is using AGOVA at. Before hydration only the path shows.
 */
export function PublicPageLink({ slug }: { slug: string }) {
  const path = `/b/${slug}`;
  const origin = useSyncExternalStore(
    noSubscription,
    () => window.location.origin,
    () => null,
  );
  const canShare = useSyncExternalStore(
    noSubscription,
    () => typeof navigator.share === 'function',
    () => false,
  );
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const url = origin ? `${origin}${path}` : path;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  }

  async function share() {
    try {
      await navigator.share({ title: 'Book with us', url });
    } catch {
      // Closing the share sheet rejects too; there is nothing to report.
    }
  }

  return (
    <div className="grid gap-2">
      <span data-testid="organization-public-url" className="font-medium break-all">
        {url}
      </span>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm">
          <a href={path} target="_blank" rel="noopener">
            <ExternalLink aria-hidden="true" />
            Open
          </a>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void copy()}
          data-testid="organization-public-copy"
        >
          {status === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {status === 'copied' ? 'Copied' : 'Copy link'}
        </Button>
        {canShare && (
          <Button type="button" variant="outline" size="sm" onClick={() => void share()}>
            <Share2 aria-hidden="true" />
            Share
          </Button>
        )}
      </div>
      <p aria-live="polite" className="text-xs text-muted-foreground">
        {status === 'failed'
          ? 'Could not copy. Select the address above and copy it.'
          : 'Send this link to guests so they can book online.'}
      </p>
    </div>
  );
}
