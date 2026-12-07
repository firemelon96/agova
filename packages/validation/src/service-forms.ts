import { z } from 'zod';
import {
  CAPACITY_MAX,
  confirmationModeSchema,
  DEPOSIT_PERCENT_MAX,
  DEPOSIT_PERCENT_MIN,
  depositPercentSchema,
  feeCollectionSchema,
  feeNameSchema,
  moneySchema,
  SERVICE_DURATION_MAX_MINUTES,
  SERVICE_FEES_MAX,
  serviceDescriptionSchema,
  serviceNameSchema,
  type Service,
} from './services';

// Form schemas for the service pages. People type amounts in pesos ("1,400.50") and durations in
// hours and minutes; these schemas turn them into the API's centavos and minutes. The API checks
// everything again and decides.

const MONEY_INPUT = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/;

/**
 * An amount typed in major units, as whole minor units: "1,400.50" is 140050, "0" is 0.
 * Returns null for an empty field and undefined for anything that is not an amount. Works on the
 * digits, never on floating point.
 */
export function parseMoneyInput(value: string): number | null | undefined {
  const text = value.trim();
  if (text === '') return null;
  if (!MONEY_INPUT.test(text)) return undefined;
  const [whole = '0', fraction = ''] = text.replaceAll(',', '').split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/** Minor units as the text a money field shows: 140050 is "1400.50", 140000 is "1400". */
export function formatMoneyInput(minor: number | null): string {
  if (minor === null) return '';
  const whole = Math.trunc(minor / 100);
  const cents = minor % 100;
  return cents === 0 ? String(whole) : `${whole}.${String(cents).padStart(2, '0')}`;
}

const AMOUNT_HINT = 'Enter an amount such as 1400 or 1,400.50.';

function money(required: boolean) {
  return z
    .string()
    .transform((value, ctx) => {
      const parsed = parseMoneyInput(value);
      if (parsed === undefined || (parsed === null && required)) {
        ctx.addIssue({ code: 'custom', message: parsed === null ? 'Enter a price.' : AMOUNT_HINT });
        return z.NEVER;
      }
      return parsed;
    })
    .pipe(required ? moneySchema : moneySchema.nullable());
}

function wholeNumber(message: string) {
  return z
    .string()
    .trim()
    .regex(/^\d{1,6}$/, message)
    .transform(Number);
}

const DEPOSIT_HINT = `Enter a whole percentage from ${DEPOSIT_PERCENT_MIN} to ${DEPOSIT_PERCENT_MAX}, or leave it empty.`;

const durationMessage = `Use between 1 minute and ${SERVICE_DURATION_MAX_MINUTES / 60} hours.`;

/** The create and edit form of a service. Its output is the API's request body. */
export const serviceFormSchema = z
  .object({
    name: serviceNameSchema,
    description: serviceDescriptionSchema,
    durationHours: wholeNumber('Enter whole hours.'),
    durationMinutes: wholeNumber('Enter whole minutes.').pipe(
      z.int().max(59, 'Use 0 to 59 minutes.'),
    ),
    defaultCapacity: wholeNumber('Enter a whole number.').pipe(
      z
        .int()
        .min(1, 'Use at least 1 seat.')
        .max(CAPACITY_MAX, `Use at most ${CAPACITY_MAX} seats.`),
    ),
    adultPrice: money(true),
    childPrice: money(false),
    infantPrice: money(false),
    privatePrice: money(false),
    confirmationMode: confirmationModeSchema,
    /** Empty: no deposit. "30" or "30%": 30 percent. */
    depositPercent: z
      .string()
      .trim()
      .transform((value, ctx) => {
        const text = value.replace(/\s*%$/, '');
        if (text === '') return null;
        if (!/^\d{1,3}$/.test(text)) {
          ctx.addIssue({ code: 'custom', message: DEPOSIT_HINT });
          return z.NEVER;
        }
        return Number(text);
      })
      .pipe(depositPercentSchema),
  })
  .superRefine(({ durationHours, durationMinutes }, ctx) => {
    const total = durationHours * 60 + durationMinutes;
    if (total < 1 || total > SERVICE_DURATION_MAX_MINUTES) {
      ctx.addIssue({ code: 'custom', path: ['durationHours'], message: durationMessage });
    }
  })
  .transform(({ durationHours, durationMinutes, ...rest }) => ({
    ...rest,
    durationMinutes: durationHours * 60 + durationMinutes,
  }));
export type ServiceFormValues = z.input<typeof serviceFormSchema>;
export type ServiceFormOutput = z.output<typeof serviceFormSchema>;

/** A new service's form: an empty draft that confirms instantly. */
export const EMPTY_SERVICE_FORM: ServiceFormValues = {
  name: '',
  description: '',
  durationHours: '',
  durationMinutes: '0',
  defaultCapacity: '',
  adultPrice: '',
  childPrice: '',
  infantPrice: '',
  privatePrice: '',
  confirmationMode: 'INSTANT',
  depositPercent: '',
};

/** An existing service as form values, for editing. */
export function serviceToFormValues(service: Service): ServiceFormValues {
  return {
    name: service.name,
    description: service.description,
    durationHours: String(Math.trunc(service.durationMinutes / 60)),
    durationMinutes: String(service.durationMinutes % 60),
    defaultCapacity: String(service.defaultCapacity),
    adultPrice: formatMoneyInput(service.adultPrice),
    childPrice: formatMoneyInput(service.childPrice),
    infantPrice: formatMoneyInput(service.infantPrice),
    privatePrice: formatMoneyInput(service.privatePrice),
    confirmationMode: service.confirmationMode,
    depositPercent: service.depositPercent === null ? '' : String(service.depositPercent),
  };
}

/** The fees form. Its output is the body of PUT .../fees. */
export const serviceFeesFormSchema = z.object({
  fees: z
    .array(
      z.object({
        name: feeNameSchema,
        amount: money(true),
        collection: feeCollectionSchema,
      }),
    )
    .max(SERVICE_FEES_MAX, `Use at most ${SERVICE_FEES_MAX} fees.`),
});
export type ServiceFeesFormValues = z.input<typeof serviceFeesFormSchema>;
export type ServiceFeesFormOutput = z.output<typeof serviceFeesFormSchema>;

export function feesToFormValues(service: Service): ServiceFeesFormValues {
  return {
    fees: service.fees.map(({ name, amount, collection }) => ({
      name,
      amount: formatMoneyInput(amount),
      collection,
    })),
  };
}
