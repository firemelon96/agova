'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { THEME_CHOICES, type ThemeChoice } from '@/lib/theme';
import { useTheme } from './theme-provider';

const OPTIONS: Record<ThemeChoice, { label: string; icon: typeof Sun }> = {
  light: { label: 'Light', icon: Sun },
  dark: { label: 'Dark', icon: Moon },
  system: { label: 'System', icon: Monitor },
};

/** Light / Dark / System, as radio items inside an existing menu (the account menu). */
export function ThemeMenuItems() {
  const { choice, setChoice } = useTheme();
  return (
    <>
      <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
        Theme
      </DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={choice}
        onValueChange={(value) => setChoice(THEME_CHOICES.find((c) => c === value) ?? 'system')}
      >
        {THEME_CHOICES.map((value) => {
          const { label, icon: Icon } = OPTIONS[value];
          return (
            <DropdownMenuRadioItem key={value} value={value} data-testid={`theme-${value}`}>
              <Icon aria-hidden="true" />
              {label}
            </DropdownMenuRadioItem>
          );
        })}
      </DropdownMenuRadioGroup>
    </>
  );
}

/** A small theme menu for pages without the account menu (the marketing footer). */
export function ThemeMenu() {
  const { choice } = useTheme();
  const { icon: Icon, label } = OPTIONS[choice];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 gap-1.5 px-2 text-xs"
          data-testid="theme-menu"
        >
          <Icon className="size-4" aria-hidden="true" />
          <span>Theme: {label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" className="min-w-40">
        <ThemeMenuItems />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
