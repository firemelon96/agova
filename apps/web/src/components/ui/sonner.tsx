'use client';

import { CircleCheck, CircleX, Info, TriangleAlert } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Toaster as Sonner, type ToasterProps } from 'sonner';
import { useIsMobile } from '@/hooks/use-mobile';

/**
 * shadcn's Sonner, styled with the design tokens (they follow the theme on <html>, so no
 * next-themes). Bottom right on desktop, top on phones; each toast has a close button, its own
 * icon and a title, and sonner reads it out through a live region.
 */
function Toaster(props: ToasterProps) {
  const isMobile = useIsMobile();
  return (
    <Sonner
      position={isMobile ? 'top-center' : 'bottom-right'}
      closeButton
      duration={4000}
      visibleToasts={3}
      icons={{
        success: <CircleCheck className="size-4 text-success" aria-hidden="true" />,
        info: <Info className="size-4 text-info" aria-hidden="true" />,
        warning: <TriangleAlert className="size-4 text-warning" aria-hidden="true" />,
        error: <CircleX className="size-4 text-destructive" aria-hidden="true" />,
      }}
      toastOptions={{
        classNames: {
          toast: 'items-start! gap-3! font-sans',
          title: 'font-semibold',
          description: 'text-muted-foreground!',
          icon: 'mt-0.5',
          actionButton: 'bg-primary! text-primary-foreground!',
        },
      }}
      style={
        {
          '--normal-bg': 'var(--popover)',
          '--normal-text': 'var(--popover-foreground)',
          '--normal-border': 'var(--border)',
          '--border-radius': 'var(--radius)',
        } as CSSProperties
      }
      {...props}
    />
  );
}

export { Toaster };
