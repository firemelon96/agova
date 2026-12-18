import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { Separator } from '@/components/ui/separator';
import { SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import { Toaster } from '@/components/ui/sonner';
import { AppSidebar, type AppSidebarProps } from './app-sidebar';
import { AppTitle } from './app-title';
import { TopBarActions } from './top-bar-actions';

/**
 * The signed-in app's frame (Current app board, Sidebar and TopBar): the sidebar, and a slim top
 * bar with the menu button, the breadcrumb, the requests bell and the public page button (shadcn
 * sidebar-07). Pages keep their own <main>. Public and sign-in pages keep the site header.
 */
export async function AppShell({
  title,
  children,
  publicPage = null,
  ...sidebar
}: AppSidebarProps & { title: string; children: ReactNode }) {
  // The sidebar remembers whether it was collapsed in this cookie (shadcn's own).
  const open = (await cookies()).get('sidebar_state')?.value !== 'false';
  return (
    <SidebarProvider defaultOpen={open}>
      <AppSidebar {...sidebar} />
      <div className="relative flex w-full min-w-0 flex-1 flex-col bg-background">
        <header className="sticky top-0 z-10 flex h-12 shrink-0 items-center gap-2 border-b bg-background px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
          <div className="min-w-0" data-testid="app-title">
            <AppTitle current={sidebar.current} fallback={title} />
          </div>
          {sidebar.current && (
            <TopBarActions
              organizationId={sidebar.current.organization.id}
              plan={sidebar.current.organization.plan}
              waitingRequests={sidebar.waitingRequests ?? null}
              publicPage={publicPage}
            />
          )}
        </header>
        <div className="flex flex-1 flex-col">{children}</div>
      </div>
      <Toaster />
    </SidebarProvider>
  );
}
