'use client';

import { createContext, useContext, useState, type MouseEvent, type ReactNode } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { parseWebsiteTab, type WebsiteTab } from '@/lib/website';

const OpenTab = createContext<((tab: WebsiteTab) => void) | null>(null);

/** Keeps the open tab in the address without reloading, so a refresh or a copied link opens it. */
function rememberTab(tab: WebsiteTab) {
  const url = new URL(window.location.href);
  url.searchParams.set('tab', tab);
  window.history.replaceState(window.history.state, '', url);
}

/**
 * The Website page's tabs: "Website", "Business details" and, where the business may have its own
 * domain, "Domain". The page reads `?tab=` to open
 * one; switching tabs updates the address.
 */
export function WebsiteTabs({
  initial,
  website,
  details,
  domain,
}: {
  initial: WebsiteTab;
  website: ReactNode;
  details: ReactNode;
  /** Null leaves the tab out. */
  domain: ReactNode;
}) {
  const [value, setValue] = useState<WebsiteTab>(initial);
  const open = (tab: WebsiteTab) => {
    setValue(tab);
    rememberTab(tab);
  };
  return (
    <OpenTab.Provider value={open}>
      <Tabs
        value={value}
        onValueChange={(next) => {
          const tab = parseWebsiteTab(next);
          if (tab) open(tab);
        }}
        className="gap-6"
      >
        <TabsList>
          <TabsTrigger value="website" data-testid="website-tab">
            Website
          </TabsTrigger>
          <TabsTrigger value="details" data-testid="details-tab">
            Business details
          </TabsTrigger>
          {domain && (
            <TabsTrigger value="domain" data-testid="domain-tab">
              Domain
            </TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="website" className="grid gap-6">
          {website}
        </TabsContent>
        <TabsContent value="details" className="grid gap-6">
          {details}
        </TabsContent>
        {domain && (
          <TabsContent value="domain" className="grid gap-6">
            {domain}
          </TabsContent>
        )}
      </Tabs>
    </OpenTab.Provider>
  );
}

/**
 * A link to one of the tabs. Inside the tabs it switches at once (keeping unsaved changes);
 * opened in a new browser tab, or elsewhere, it is an ordinary link.
 */
export function TabLink({
  href,
  tab,
  className,
  children,
}: {
  href: string;
  tab: WebsiteTab;
  className?: string;
  children: ReactNode;
}) {
  const open = useContext(OpenTab);
  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    const plain = event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey;
    if (!open || !plain) return;
    event.preventDefault();
    open(tab);
    window.scrollTo({ top: 0 });
  }
  return (
    <a href={href} onClick={onClick} className={className}>
      {children}
    </a>
  );
}
