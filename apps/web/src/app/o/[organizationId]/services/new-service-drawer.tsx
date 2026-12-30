'use client';

import type { OrganizationPlan, ServiceKind } from '@agova/validation';
import { ChevronDown, Plus } from 'lucide-react';
import { useState } from 'react';
import { ServiceTypeTile } from '@/components/service-type-badge';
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
import { AccommodationForm } from './accommodation-form';
import { RentalForm } from './rental-form';
import { ServiceForm } from './service-form';

/**
 * "New service" asks what is being added, Tour, Transfer, Rental or
 * Accommodation (Services by type board, owner decision 2026-12-22; ADR-0021, ADR-0022), then opens that type's create form in a drawer over the list (owner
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
  // "Change type" in a rental's drawer closes it and opens the menu again (NewRental board).
  const [menuOpen, setMenuOpen] = useState(false);
  const type = serviceTypeOf(shown);
  // Rentals and accommodation have a Cancel beside Create, so the top button changes the type.
  const ownForm = shown === 'RENTAL' || shown === 'ACCOMMODATION';
  const cancel = (
    <DrawerClose asChild>
      <Button type="button" variant="outline">
        Cancel
      </Button>
    </DrawerClose>
  );
  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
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
              <ServiceTypeTile kind={t.kind} />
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
                  {shown === 'RENTAL'
                    ? 'Items guests take and bring back. It starts as a draft.'
                    : shown === 'ACCOMMODATION'
                      ? 'Rooms or cottages booked by the night. It starts as a draft.'
                      : 'It starts as a draft. Add fees and publish it on the next page.'}
                </DrawerDescription>
              </div>
              {ownForm ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setKind(null);
                    setMenuOpen(true);
                  }}
                >
                  Change type
                </Button>
              ) : (
                <DrawerClose asChild>
                  <Button variant="ghost" size="sm">
                    Cancel
                  </Button>
                </DrawerClose>
              )}
            </DrawerHeader>
            <div className="overflow-y-auto px-4 pb-8" data-vaul-no-drag>
              {/* A new form for each type chosen. */}
              {shown === 'RENTAL' ? (
                <RentalForm {...{ organizationId, currency, plan, cancel }} />
              ) : shown === 'ACCOMMODATION' ? (
                <AccommodationForm {...{ organizationId, currency, plan, cancel }} />
              ) : (
                <ServiceForm
                  key={shown}
                  organizationId={organizationId}
                  currency={currency}
                  plan={plan}
                  kind={shown}
                />
              )}
            </div>
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
