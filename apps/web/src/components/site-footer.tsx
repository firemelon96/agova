import Link from 'next/link';

export function SiteFooter() {
  return (
    <footer className="border-t">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-2 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>AGOVA · Business in Motion.</p>
        <Link href="/status" className="underline-offset-4 hover:text-foreground hover:underline">
          System status
        </Link>
      </div>
    </footer>
  );
}
