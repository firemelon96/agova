'use client';

import type { OrganizationPlan } from '@agova/validation';
import { Bell, ChevronDown, Copy, ExternalLink, Globe, Pencil, QrCode } from 'lucide-react';
import Link from 'next/link';
import { useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { requestBadge } from '@/lib/organization-sections';
import { displayAddress } from '@/lib/public-page-status';
import { qrCode } from '@/lib/qr';
import { cn } from '@/lib/utils';

const noSubscription = () => () => undefined;

/**
 * The top bar's right side (Current app board, TopBar): a bell for guests' requests waiting for an
 * answer, and the public page button with its menu. Display only: the pages and the API decide.
 */
export function TopBarActions({
  organizationId,
  plan,
  waitingRequests,
  publicPage,
}: {
  organizationId: string;
  plan: OrganizationPlan;
  /** Null for members who don't answer requests: no bell. */
  waitingRequests: number | null;
  publicPage: { slug: string; live: boolean | null } | null;
}) {
  return (
    <div className="ml-auto flex shrink-0 items-center gap-2">
      {waitingRequests !== null && (
        <RequestsBell organizationId={organizationId} count={waitingRequests} />
      )}
      {publicPage && (
        <PublicPageButton
          organizationId={organizationId}
          plan={plan}
          slug={publicPage.slug}
          live={publicPage.live}
        />
      )}
    </div>
  );
}

function RequestsBell({ organizationId, count }: { organizationId: string; count: number }) {
  const badge = requestBadge(count);
  return (
    <Button asChild variant="ghost" size="icon" className="relative size-8">
      <Link
        href={`/o/${organizationId}/bookings?view=list`}
        aria-label={badge ? `Requests waiting for your answer: ${badge}` : 'No requests waiting'}
        data-testid="requests-bell"
      >
        <Bell aria-hidden="true" />
        {badge && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-none font-semibold text-destructive-foreground tabular-nums"
          >
            {badge}
          </span>
        )}
      </Link>
    </Button>
  );
}

function PublicPageButton({
  organizationId,
  plan,
  slug,
  live,
}: {
  organizationId: string;
  plan: OrganizationPlan;
  slug: string;
  live: boolean | null;
}) {
  const path = `/b/${slug}`;
  // The browser's own origin, so the address is the one the member uses Kumpas at.
  const origin = useSyncExternalStore(
    noSubscription,
    () => window.location.origin,
    () => null,
  );
  const url = origin ? `${origin}${path}` : path;
  const [qrOpen, setQrOpen] = useState(false);
  const edit =
    plan === 'WEBSITE'
      ? { href: `/o/${organizationId}/website`, label: 'Edit website' }
      : { href: `/o/${organizationId}/public-page`, label: 'Business details' };

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Link copied');
    } catch {
      toast.error('Could not copy. Open the page and copy its address.');
    }
  }

  return (
    <div className="flex items-center rounded-md border bg-card shadow-xs">
      <Button asChild variant="ghost" size="sm" className="relative size-8 rounded-r-none p-0">
        <a
          href={path}
          target="_blank"
          rel="noopener"
          title={live === false ? 'Open your public page (not live yet)' : 'Open your public page'}
          data-testid="public-page-open"
        >
          <Globe aria-hidden="true" />
          {live !== null && (
            <span
              aria-hidden="true"
              className={cn(
                'absolute top-1 right-1 size-2 rounded-full border-[1.5px] border-card',
                live ? 'bg-success' : 'bg-warning',
              )}
            />
          )}
          <span className="sr-only">
            Open your public page
            {live === true ? ' (live)' : live === false ? ' (not live yet)' : ''}
          </span>
        </a>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 rounded-l-none border-l px-1.5"
            aria-label="Public page menu"
            data-testid="public-page-menu"
          >
            <ChevronDown aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel className="grid gap-1 font-normal">
            <span className="text-xs text-muted-foreground">Your booking page</span>
            <span
              className="font-mono text-xs break-all text-foreground"
              data-testid="public-page-address"
            >
              {displayAddress(url)}
            </span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void copy()}>
            <Copy aria-hidden="true" />
            Copy link
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setQrOpen(true)}>
            <QrCode aria-hidden="true" />
            Show QR code
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={path} target="_blank" rel="noopener">
              <ExternalLink aria-hidden="true" />
              Open in a new tab
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={edit.href}>
              <Pencil aria-hidden="true" />
              {edit.label}
            </Link>
          </DropdownMenuItem>
          {live === false && (
            <p
              className="mx-1 mt-1 rounded-md bg-warning-subtle px-2 py-1.5 text-xs text-warning-text"
              data-testid="public-page-not-live"
            >
              Guests can&apos;t book yet: publish your website or at least one service first.
            </p>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={qrOpen} onOpenChange={setQrOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>QR code for your booking page</DialogTitle>
            <DialogDescription>
              Guests scan it to open {displayAddress(url)}. Print it or show it at your counter.
            </DialogDescription>
          </DialogHeader>
          {qrOpen && origin && <QrImage text={url} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function QrImage({ text }: { text: string }) {
  const { size, path } = qrCode(text);
  // A quiet zone of four modules around the code, as scanners expect.
  return (
    <svg
      viewBox={`-4 -4 ${size + 8} ${size + 8}`}
      role="img"
      aria-label={`QR code for ${displayAddress(text)}`}
      className="mx-auto size-56 rounded-md bg-white"
      shapeRendering="crispEdges"
      data-testid="public-page-qr"
    >
      <path d={path} fill="#000" />
    </svg>
  );
}
