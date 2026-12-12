import { ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { pageItems } from '@/lib/pagination';
import { cn } from '@/lib/utils';

/**
 * Previous, the page numbers and Next, as links: each page has its own address, so it can be
 * shared and survives a refresh.
 */
export function Pager({
  page,
  count,
  href,
  label = 'Pages',
}: {
  page: number;
  count: number;
  href: (page: number) => string;
  label?: string;
}) {
  if (count <= 1) return null;
  const step = (to: number, text: string, icon: 'prev' | 'next') => {
    const disabled = to < 1 || to > count;
    const content = (
      <>
        {icon === 'prev' && <ChevronLeft aria-hidden="true" />}
        <span className="hidden sm:inline">{text}</span>
        {icon === 'next' && <ChevronRight aria-hidden="true" />}
      </>
    );
    const className = cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'gap-1');
    return disabled ? (
      <span aria-disabled="true" className={cn(className, 'pointer-events-none opacity-50')}>
        {content}
      </span>
    ) : (
      <Link href={href(to)} scroll={false} aria-label={`${text} page`} className={className}>
        {content}
      </Link>
    );
  };

  return (
    <nav aria-label={label} className="flex justify-center" data-testid="pager">
      <ul className="flex flex-wrap items-center gap-1">
        <li>{step(page - 1, 'Previous', 'prev')}</li>
        {pageItems(page, count).map((item, i) =>
          item === 'gap' ? (
            <li key={`gap-${i}`} aria-hidden="true" className="px-1 text-muted-foreground">
              …
            </li>
          ) : (
            <li key={item}>
              <Link
                href={href(item)}
                scroll={false}
                aria-label={`Page ${item}`}
                aria-current={item === page ? 'page' : undefined}
                className={cn(
                  buttonVariants({ variant: item === page ? 'outline' : 'ghost', size: 'sm' }),
                  'min-w-8 tabular-nums',
                )}
              >
                {item}
              </Link>
            </li>
          ),
        )}
        <li>{step(page + 1, 'Next', 'next')}</li>
      </ul>
    </nav>
  );
}
