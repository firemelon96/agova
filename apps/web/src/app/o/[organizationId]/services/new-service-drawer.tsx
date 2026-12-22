'use client';

import type { OrganizationPlan, ServiceKind } from '@agova/validation';
import { ChevronDown, Plus } from 'lucide-react';
import { useState } from 'react';
import { ServiceTypeIcon } from '@/components/service-type-badge';
import { Button } from '@/components/ui/button';
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SERVICE_TYPES, serviceTypeOf } from '@/lib/service-types';
import { cn } from '@/lib/utils';
import { ServiceForm } from './service-form';

/**
 * "New service" asks what is being added, Tour or Transfer (Services by type board, owner
 * decision 2026-12-22), then opens that type's create form in a drawer over the list (owner
 * decision, 2026-12-13); saving it goes on to the new service's page. The Overview opens it too,
 * as "Add service". `/services/new` stays for links from elsewhere.
 */
export function NewServiceDrawer({
  organizationId,
  currency,
  plan,
  label = 'New service',
  variant = 'default',
  size = 'default',
  full = false,
}: {
  organizationId: string;
  currency: string;
  plan: OrganizationPlan;
  label?: string;
  variant?: 'default' | 'outline';
  size?: 'default' | 'lg';
  /** At the service limit: the button is shown disabled, and the page says why. */
  full?: boolean;
}) {
  if (full) {
    return (
      <Button
        data-testid="new-service"
        variant={variant}
        size={size}
        disabled
        aria-describedby="service-limit"
      >
        <Plus aria-hidden /> {label}
      </Button>
    );
  }
  return <NewServiceMenu {...{ organizationId, currency, plan, label, variant, size }} />;
}

function NewServiceMenu({
  organizationId,
  currency,
  plan,
  label,
  variant,
  size,
}: {
  organizationId: string;
  currency: string;
  plan: OrganizationPlan;
  label: string;
  variant: 'default' | 'outline';
  size: 'default' | 'lg';
}) {
  // The type chosen in the menu, whose drawer is open; null while closed.
  const [kind, setKind] = useState<ServiceKind | null>(null);
  // Kept while the drawer closes, so its title doesn't change as it slides away.
  const [shown, setShown] = useState<ServiceKind>('TOUR');
  const type = serviceTypeOf(shown);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button data-testid="new-service" variant={variant} size={size}>
            <Plus aria-hidden /> {label}
            <ChevronDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-80">
          <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
            What are you adding?
          </DropdownMenuLabel>
          {SERVICE_TYPES.map((t) => (
            <DropdownMenuItem
              key={t.kind}
              data-testid={`new-service-${t.slug}`}
              className="items-start gap-3 py-2.5"
              onSelect={() => {
                setShown(t.kind);
                setKind(t.kind);
              }}
            >
              <span
                className={cn(
                  'grid size-9 shrink-0 place-items-center rounded-lg border',
                  t.kind === 'TRANSFER'
                    ? 'border-transfer-border bg-transfer-subtle text-transfer-text'
                    : 'border-tour-border bg-tour-subtle text-tour-text',
                )}
              >
                <ServiceTypeIcon kind={t.kind} className="text-current" />
              </span>
              <span className="grid gap-0.5">
                <span className="font-semibold">{t.name}</span>
                <span className="text-xs text-muted-foreground">{t.hint}</span>
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Drawer open={kind !== null} onOpenChange={(open) => !open && setKind(null)}>
        <DrawerContent>
          <div className="mx-auto grid min-h-0 w-full max-w-2xl flex-1 grid-rows-[auto_minmax(0,1fr)]">
            <DrawerHeader className="flex-row items-start justify-between gap-4 text-left md:text-left">
              <div className="grid gap-1 text-left">
                <DrawerTitle>New {type.name.toLowerCase()}</DrawerTitle>
                <DrawerDescription>
                  It starts as a draft. Add fees and publish it on the next page.
                </DrawerDescription>
              </div>
              <DrawerClose asChild>
                <Button variant="ghost" size="sm">
                  Cancel
                </Button>
              </DrawerClose>
            </DrawerHeader>
            <div className="overflow-y-auto px-4 pb-8" data-vaul-no-drag>
              {/* A new form for each type chosen. */}
              <ServiceForm
                key={shown}
                organizationId={organizationId}
                currency={currency}
                plan={plan}
                kind={shown}
              />
            </div>
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
