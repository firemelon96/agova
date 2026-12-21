'use client';

import type {
  OrganizationAction,
  OrganizationPlan,
  OrganizationRole,
  OrganizationSummary,
  StoredImage,
} from '@agova/validation';
import {
  Activity,
  CalendarCheck,
  CalendarClock,
  Check,
  ChevronsUpDown,
  CircleUser,
  CreditCard,
  Globe,
  LayoutDashboard,
  LogOut,
  Map,
  Plus,
  Store,
  type LucideIcon,
  Users,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import { KumpasLogo } from '@/components/kumpas-logo';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar';
import {
  activeSection,
  initials,
  organizationSections,
  type OrganizationSectionKey,
  requestBadge,
} from '@/lib/organization-sections';
import { roleLabel } from '@/lib/organizations';
import { ThemeMenuItems } from '@/components/theme-menu';
import { PLATFORM_PATH } from '@/lib/platform';

const SECTION_ICONS: Record<OrganizationSectionKey, LucideIcon> = {
  overview: LayoutDashboard,
  bookings: CalendarCheck,
  departures: CalendarClock,
  services: Map,
  website: Globe,
  'business-details': Store,
  members: Users,
  payments: CreditCard,
};

export interface AppSidebarProps {
  /** `isOperator`: show the Kumpas dashboard in the account menu (ADR-0019; display only). */
  user: { name: string; email: string; isOperator?: boolean };
  organizations: OrganizationSummary[];
  /** The organization shown (viewed, or last opened on /account); null when there is none. */
  current: {
    organization: { id: string; name: string; plan: OrganizationPlan };
    role: OrganizationRole;
    permissions: OrganizationAction[];
  } | null;
  /** Guests' requests waiting for an answer, shown on Bookings; null when not known. */
  waitingRequests?: number | null;
  /** The public booking page: its slug, and whether it takes bookings (null: not known). */
  publicPage?: { slug: string; live: boolean | null } | null;
  /**
   * The viewed business's logo, as its published website shows it; null: its initials. `resizable`
   * says whether Next.js may resize it (a picture on Kumpas's media host).
   */
  logo?: (StoredImage & { resizable: boolean }) | null;
}

/**
 * The signed-in app's sidebar (shadcn sidebar-07 layout): the organization switcher, the
 * organization's sections, and the account menu. It collapses to icons on desktop and opens as a
 * sheet on phones. Navigation only: every page and the API check membership again.
 */
export function AppSidebar({
  user,
  organizations,
  current,
  waitingRequests = null,
  logo = null,
}: AppSidebarProps) {
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <OrganizationSwitcher
          organizations={organizations}
          current={current ? { ...current.organization, role: current.role } : null}
          logo={current ? logo : null}
        />
      </SidebarHeader>
      <SidebarContent>
        {current && (
          <OrganizationNav
            organizationId={current.organization.id}
            permissions={current.permissions}
            plan={current.organization.plan}
            waitingRequests={waitingRequests}
          />
        )}
      </SidebarContent>
      <SidebarFooter>
        <UserMenu user={user} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

/** Closes the phone sheet after a link is followed, so the page is not hidden behind it. */
function useCloseOnNavigate() {
  const { isMobile, setOpenMobile } = useSidebar();
  return () => {
    if (isMobile) setOpenMobile(false);
  };
}

function OrganizationSwitcher({
  organizations,
  current,
  logo,
}: {
  organizations: OrganizationSummary[];
  current: { id: string; name: string; role: OrganizationRole } | null;
  logo: (StoredImage & { resizable: boolean }) | null;
}) {
  const close = useCloseOnNavigate();
  const label =
    current?.name ?? (organizations.length ? 'Choose an organization' : 'No organization');
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              tooltip="Switch organization"
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
              data-testid="organization-switcher"
            >
              {logo ? (
                // The business's logo (owner request, 2026-12-19); its name stands beside it.
                <div
                  aria-hidden="true"
                  className="flex aspect-square size-8 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-white"
                  data-testid="sidebar-logo"
                >
                  <Image
                    src={logo.url}
                    alt=""
                    width={logo.width}
                    height={logo.height}
                    sizes="32px"
                    unoptimized={!logo.resizable}
                    className="size-full object-contain"
                  />
                </div>
              ) : (
                <div
                  aria-hidden="true"
                  className="flex aspect-square size-8 items-center justify-center rounded-md bg-brand text-xs font-semibold text-brand-foreground"
                >
                  {current ? initials(current.name) : null}
                </div>
              )}
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-semibold" data-testid="sidebar-organization">
                  {label}
                </span>
                <span className="truncate text-xs text-muted-foreground" data-testid="sidebar-role">
                  {current ? (
                    roleLabel(current.role)
                  ) : (
                    <KumpasLogo className="h-3.5 w-auto text-foreground" />
                  )}
                </span>
              </div>
              <ChevronsUpDown className="ml-auto" aria-hidden="true" />
              <span className="sr-only">Switch organization</span>
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            side="bottom"
            className="w-(--radix-dropdown-menu-trigger-width) min-w-56"
          >
            <DropdownMenuLabel>Your organizations</DropdownMenuLabel>
            {organizations.map((organization) => {
              const isCurrent = organization.id === current?.id;
              return (
                <DropdownMenuItem key={organization.id} asChild>
                  <Link
                    href={`/o/${organization.id}`}
                    aria-current={isCurrent ? 'page' : undefined}
                    onClick={close}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="truncate">{organization.name}</span>
                    {isCurrent && <Check aria-hidden="true" className="size-4" />}
                  </Link>
                </DropdownMenuItem>
              );
            })}
            {organizations.length === 0 && (
              <p className="px-2 py-1.5 text-sm text-muted-foreground">None yet.</p>
            )}
            <DropdownMenuSeparator />
            {/* Only AGOVA creates organizations for now (ADR-0012); shown so owners know where it
                will be. */}
            <DropdownMenuItem disabled className="items-start">
              <Plus aria-hidden="true" className="mt-0.5" />
              <span className="grid">
                <span>Add organization</span>
                <span className="text-xs text-muted-foreground">
                  Coming later. Kumpas sets up new businesses for now.
                </span>
              </span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function OrganizationNav({
  organizationId,
  permissions,
  plan,
  waitingRequests,
}: {
  organizationId: string;
  permissions: OrganizationAction[];
  plan: OrganizationPlan;
  waitingRequests: number | null;
}) {
  const pathname = usePathname();
  const close = useCloseOnNavigate();
  const sections = organizationSections(organizationId, permissions, plan);
  const active = activeSection(pathname, sections);
  return (
    <SidebarGroup>
      <SidebarGroupLabel>Organization</SidebarGroupLabel>
      <nav aria-label="Organization">
        <SidebarMenu>
          {sections.map((section) => {
            const Icon = SECTION_ICONS[section.key];
            const isActive = section.key === active;
            const badge = section.key === 'bookings' ? requestBadge(waitingRequests) : null;
            return (
              <SidebarMenuItem key={section.key}>
                <SidebarMenuButton asChild isActive={isActive} tooltip={section.label}>
                  <Link
                    href={section.href}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={close}
                  >
                    <Icon aria-hidden="true" />
                    <span>{section.label}</span>
                    {badge && (
                      <span className="sr-only">
                        , {waitingRequests === 1 ? '1 request' : `${badge} requests`} waiting
                      </span>
                    )}
                  </Link>
                </SidebarMenuButton>
                {badge && (
                  <SidebarMenuBadge
                    aria-hidden="true"
                    className="rounded-full bg-primary px-1.5 text-primary-foreground peer-hover/menu-button:text-primary-foreground peer-data-[active=true]/menu-button:text-primary-foreground"
                    data-testid="requests-badge"
                  >
                    {badge}
                  </SidebarMenuBadge>
                )}
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </nav>
    </SidebarGroup>
  );
}

function UserMenu({ user }: { user: { name: string; email: string; isOperator?: boolean } }) {
  const router = useRouter();
  const close = useCloseOnNavigate();
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSigningOut(true);
    try {
      // Same-origin request; the browser sends the session cookie and Origin header.
      const res = await fetch('/api/auth/sign-out', { method: 'POST' });
      if (res.ok) {
        router.push('/sign-in');
        router.refresh();
        return;
      }
    } catch {
      // Falls through: the account page has a sign-out button that reports errors.
    }
    setSigningOut(false);
    router.push('/account');
  }

  const who = (detail: string) => (
    <>
      <Avatar className="size-8">
        <AvatarFallback className="bg-muted text-xs font-semibold">
          {initials(user.name)}
        </AvatarFallback>
      </Avatar>
      <div className="grid flex-1 text-left text-sm leading-tight">
        <span className="truncate font-medium">{user.name}</span>
        <span className="truncate text-xs text-muted-foreground">{detail}</span>
      </div>
    </>
  );
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              tooltip="Account"
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
              data-testid="user-menu"
            >
              {who('Account · Sign out')}
              <ChevronsUpDown className="ml-auto size-4" aria-hidden="true" />
              <span className="sr-only">Account menu</span>
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            side="top"
            className="w-(--radix-dropdown-menu-trigger-width) min-w-56"
          >
            <DropdownMenuLabel className="p-0 font-normal">
              <div className="flex items-center gap-2 px-1 py-1.5">{who(user.email)}</div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href="/account" onClick={close}>
                <CircleUser aria-hidden="true" />
                Account
              </Link>
            </DropdownMenuItem>
            {user.isOperator && (
              <DropdownMenuItem asChild>
                <Link href={PLATFORM_PATH} onClick={close} data-testid="platform-link">
                  <LayoutDashboard aria-hidden="true" />
                  Kumpas dashboard
                </Link>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem asChild>
              <Link href="/status" onClick={close}>
                <Activity aria-hidden="true" />
                System status
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <ThemeMenuItems />
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={signingOut} onSelect={() => void signOut()}>
              <LogOut aria-hidden="true" />
              {signingOut ? 'Signing out…' : 'Sign out'}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
