import type { PublicCatalogResponse } from '@agova/validation';

/** What the business wants guests to read before booking: its policy, fees and what to bring. */
export function BeforeYouBook({
  profile,
  fees = [],
}: {
  profile: PublicCatalogResponse['organization']['profile'];
  /** The fees paid on the day, one line each. */
  fees?: string[];
}) {
  if (!profile.cancellationPolicy && !profile.whatToBring && fees.length === 0) return null;
  return (
    <section aria-labelledby="before-heading" className="grid gap-2 text-sm">
      <h3 id="before-heading" className="text-base font-semibold">
        Before you book
      </h3>
      {profile.cancellationPolicy && (
        <p className="break-words whitespace-pre-line text-muted-foreground">
          {profile.cancellationPolicy}
        </p>
      )}
      {fees.map((fee) => (
        <p key={fee} className="text-muted-foreground">
          {fee}
        </p>
      ))}
      {profile.whatToBring && (
        <p className="break-words whitespace-pre-line text-muted-foreground">
          <span className="font-medium text-foreground">What to bring: </span>
          {profile.whatToBring}
        </p>
      )}
    </section>
  );
}
