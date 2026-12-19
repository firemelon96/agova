'use client';

import type { OrganizationPlan } from '@agova/validation';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from '@/components/ui/drawer';
import { ServiceForm } from './service-form';

/**
 * "New service" opens the create form in a drawer over the list (owner decision, 2026-12-13);
 * saving it goes on to the new service's page. The Overview opens it too, as "Add service".
 * `/services/new` stays for links from elsewhere.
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
  return (
    <Drawer>
      <DrawerTrigger asChild>
        <Button data-testid="new-service" variant={variant} size={size}>
          <Plus aria-hidden /> {label}
        </Button>
      </DrawerTrigger>
      <DrawerContent>
        <div className="mx-auto grid min-h-0 w-full max-w-2xl flex-1 grid-rows-[auto_minmax(0,1fr)]">
          <DrawerHeader className="flex-row items-start justify-between gap-4 text-left md:text-left">
            <div className="grid gap-1 text-left">
              <DrawerTitle>New service</DrawerTitle>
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
            <ServiceForm organizationId={organizationId} currency={currency} plan={plan} />
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
