import { Badge } from '@/components/ui/badge';

const departures = [
  { time: '08:00', trip: 'Island hopping, Tour A', taken: 10, capacity: 12 },
  { time: '09:30', trip: 'Big Lagoon kayak', taken: 4, capacity: 8, requests: 1 },
  { time: '13:00', trip: 'Airport transfer', taken: 7, capacity: 14 },
];

/**
 * A drawing of the bookings screen for the home page, made of plain elements (no images, no
 * third-party content). The trips are made up and the whole thing is hidden from screen
 * readers, which get one sentence instead.
 */
export function ProductPreview() {
  return (
    <figure className="w-full">
      <figcaption className="sr-only">
        An illustration of Kumpas&apos;s bookings screen: today&apos;s departures with seats taken
        and a request waiting.
      </figcaption>
      <div aria-hidden="true" className="grid gap-4 rounded-xl border bg-card p-5 select-none">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Bookings</p>
            <p className="font-semibold">Today</p>
          </div>
          <Badge variant="warning">1 request waiting</Badge>
        </div>
        <ul className="grid gap-3">
          {departures.map((d) => (
            <li key={d.time} className="grid gap-2 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="font-medium">
                  <span className="mr-2 tabular-nums text-muted-foreground">{d.time}</span>
                  {d.trip}
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {d.capacity - d.taken} left
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${(d.taken / d.capacity) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
        <div className="flex items-center justify-between rounded-lg bg-secondary px-3 py-2 text-sm">
          <span>
            Booking <span className="font-mono font-semibold">7KQ2M4XD</span>
          </span>
          <Badge variant="success">Deposit paid</Badge>
        </div>
      </div>
    </figure>
  );
}
