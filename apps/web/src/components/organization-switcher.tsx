'use client';

import type { OrganizationSummary } from '@agova/validation';
import { Check, ChevronsUpDown } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

interface OrganizationSwitcherProps {
  current: { id: string; name: string };
  organizations: OrganizationSummary[];
}

/**
 * Switches between the user's organizations (ADR-0012). Each entry is a link to /o/<id>; the API
 * checks membership again on every page.
 */
export function OrganizationSwitcher({ current, organizations }: OrganizationSwitcherProps) {
  if (organizations.length < 2) {
    return null;
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="max-w-full">
          <span className="truncate">Switch organization</span>
          <ChevronsUpDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Your organizations</DropdownMenuLabel>
        {organizations.map((organization) => {
          const isCurrent = organization.id === current.id;
          return (
            <DropdownMenuItem key={organization.id} asChild>
              <Link
                href={`/o/${organization.id}`}
                aria-current={isCurrent ? 'page' : undefined}
                className="flex items-center justify-between gap-2"
              >
                <span className="truncate">{organization.name}</span>
                {isCurrent && <Check aria-hidden="true" className="size-4" />}
              </Link>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
