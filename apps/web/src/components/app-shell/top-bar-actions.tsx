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
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { requestBadge } from '@/lib/organization-sections';
import { displayAddress } from '@/lib/public-page-status';
import { qrCode } from '@/lib/qr';
import { cn } from '@/lib/utils';
import type { WaitingRequestList } from '@/lib/waiting-requests';

const noSubscription = () => () => undefined;

/**
 * The top bar's right side (Current app board, TopBar): a bell for guests' requests waiting for an
 * answer, which lists them (owner request 2026-12-22, in place of the notice on Bookings), and the
 * public page button with its menu. Display only: the pages and the API decide.
 */
export function TopBarActions({
  organizationId,
  plan,
  requestList,
  publicPage,
}: {
  organizationId: string;
  plan: OrganizationPlan;
  /** Null for members who don't answer requests: no bell. */
  requestList: WaitingRequestList | null;
  publicPage: { slug: string; live: boolean | null } | null;
}) {
  return (
    <div className="ml-auto flex shrink-0 items-center gap-2">
      {requestList !== null && <RequestsBell organizationId={organizationId} list={requestList} />}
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

function RequestsBell({
  organizationId,
  list,
}: {
  organizationId: string;
  list: WaitingRequestList;
}) {
  // Controlled, so a request opened from the list closes it: the bell stays mounted between pages.
  const [open, setOpen] = useState(false);
  const count = list.state === 'ok' ? list.items.length : 0;
  const badge = requestBadge(count);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="relative size-10"
          aria-label={badge ? `Requests waiting for your answer: ${badge}` : 'No requests waiting'}
          data-testid="requests-bell"
        >
          <Bell aria-hidden="true" />
          {badge && (
            <span
              aria-hidden="true"
              className="absolute top-1 right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-background bg-destructive px-1 text-[11px] leading-none font-semibold text-destructive-foreground tabular-nums"
            >
              {badge}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="grid max-h-[min(32rem,calc(100dvh-5rem))] w-[min(24rem,calc(100vw-2rem))] grid-rows-[auto_minmax(0,1fr)] gap-3 p-0"
        data-testid="waiting-requests"
      >
        <div className="grid gap-0.5 px-4 pt-4">
          <h2 className="text-sm font-semibold">
            {list.state === 'unavailable'
              ? 'Booking requests'
              : count === 0
                ? 'No requests waiting'
                : `${count} booking ${count === 1 ? 'request' : 'requests'} waiting for your answer`}
          </h2>
          {list.state === 'ok' && list.truncated && (
            <p className="text-xs text-muted-foreground">Showing the first ones.</p>
          )}
        </div>
        {list.state === 'unavailable' ? (
          <p className="px-4 pb-4 text-sm text-destructive-text">
            We could not load booking requests right now.
          </p>
        ) : count === 0 ? (
          <p className="px-4 pb-4 text-sm text-muted-foreground">
            Guests&apos; requests show here until you answer them.
          </p>
        ) : (
          <ul className="grid content-start divide-y overflow-y-auto border-t">
            {list.items.map((item) => (
              <li key={item.id}>
                <Link
                  href={`/o/${organizationId}/bookings/${item.id}`}
                  onClick={() => setOpen(false)}
                  className="grid gap-0.5 px-4 py-3 text-sm hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
                >
                  <span className="font-medium break-words">{item.guestName}</span>
                  <span className="break-words text-muted-foreground">{item.trip}</span>
                  {item.answerBy && <span className="text-warning-text">{item.answerBy}</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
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
