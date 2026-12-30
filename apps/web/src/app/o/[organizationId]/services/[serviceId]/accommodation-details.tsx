import { needsDepositOnline } from '@agova/booking';
import type { Service } from '@agova/validation';
import { Card, CardContent } from '@/components/ui/card';
import {
  amenityLabels,
  bedroomLine,
  houseRuleLines,
  PLACE_TYPE_OPTIONS,
  shortMoney,
} from '@/lib/accommodation';
import { minuteLabel } from '@/lib/service-list';

/** A room type's or a house's settings and listing details, read-only, for staff (ADR-0022). */
export function AccommodationDetails({
  service,
  currency,
}: {
  service: Service;
  currency: string;
}) {
  const a = service.accommodation;
  if (!a) return null;
  const d = a.details;
  const amenities = amenityLabels(d);
  const rules = houseRuleLines(d.houseRules);
  const rows: [string, string][] = [
    ['Type of place', PLACE_TYPE_OPTIONS.find((o) => o.value === d.placeType)?.label ?? ''],
    ['How many like this', String(a.roomCount)],
    [
      'Check-in and check-out',
      `From ${minuteLabel(a.checkInMinute)}, by ${minuteLabel(a.checkOutMinute)}`,
    ],
    ['Address', a.place],
    ['Normal price', `${shortMoney(a.nightlyPrice, currency)} a night`],
    ['Shortest stay', a.minNights === 1 ? '1 night' : `${a.minNights} nights`],
    ['Adults included', String(a.adultsIncluded)],
    ['Most guests', String(a.guestsPerRoom)],
    [
      'Fee per extra adult',
      a.extraAdultFee === 0 ? 'None' : `${shortMoney(a.extraAdultFee, currency)} a night`,
    ],
    [
      'Deposit',
      service.depositPercent === null
        ? needsDepositOnline({ placeType: d.placeType, hasRooms: a.houseRooms.length > 0 })
          ? 'None, so guests can’t book it online'
          : 'None'
        : `${service.depositPercent}%, returned in full up to ${a.refundDays ?? 0} days before check-in`,
    ],
    ...d.bedrooms.map((b, i): [string, string] => [`Bedroom ${i + 1}`, bedroomLine(b)]),
    ...(d.bathrooms === null ? [] : [['Bathrooms', String(d.bathrooms)] as [string, string]]),
    ...(d.floorArea === null ? [] : [['Floor area', `${d.floorArea} m²`] as [string, string]]),
    ...(amenities.length === 0 ? [] : [['Amenities', amenities.join(', ')] as [string, string]]),
    ...(rules.length === 0 ? [] : [['House rules', rules.join('\n')] as [string, string]]),
  ];
  return (
    <Card>
      <CardContent className="grid gap-4">
        {service.description && (
          <p className="text-sm break-words whitespace-pre-line">{service.description}</p>
        )}
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label} className="grid content-start gap-0.5">
              <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
              <dd className="font-medium break-words whitespace-pre-line">{value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}
