import { PageMain } from '@/components/page-main';
import { Skeleton } from '@/components/ui/skeleton';

/** Shown while the Kumpas dashboard's figures load (ADR-0019). */
export default function PlatformLoading() {
  return (
    <PageMain aria-busy="true" aria-label="Loading the Kumpas dashboard">
      <Skeleton className="h-14 w-80 rounded-lg" />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(230px,1fr))] gap-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-32 rounded-xl" />
        ))}
      </div>
      <div className="flex flex-wrap gap-4">
        <Skeleton className="h-64 flex-[1_1_320px] rounded-xl" />
        <Skeleton className="h-64 flex-[1_1_320px] rounded-xl" />
      </div>
      <Skeleton className="h-96 rounded-xl" />
    </PageMain>
  );
}
