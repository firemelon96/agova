import { z } from 'zod';
import {
  DEPOSIT_PERCENT_MAX,
  DEPOSIT_PERCENT_MIN,
  depositPercentSchema,
  moneySchema,
  TIME_STEP_MINUTES,
} from './services';

// Fields the service forms share: what people type, as the API's centavos, minutes and numbers.
// Not exported from the package, but for the few helpers service-forms.ts passes on.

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

export function money(required: boolean) {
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

export function wholeNumber(message: string) {
  return z
    .string()
    .trim()
    .regex(/^\d{1,6}$/, message)
    .transform(Number);
}

const DEPOSIT_HINT = `Enter a whole percentage from ${DEPOSIT_PERCENT_MIN} to ${DEPOSIT_PERCENT_MAX}, or leave it empty.`;

/** Empty: no deposit. "30" or "30%": 30 percent. */
export function depositField() {
  return z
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
    .pipe(depositPercentSchema);
}

/** An optional whole number: empty is null. */
export function optionalWhole(message: string) {
  return z
    .string()
    .trim()
    .regex(/^\d{0,6}$/, message)
    .transform((value) => (value === '' ? null : Number(value)));
}

const TIME_OF_DAY = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "07:30" as 450 minutes after midnight. */
export function timeInput() {
  return z
    .string()
    .trim()
    .regex(TIME_OF_DAY, 'Pick a time.')
    .transform((value) => {
      const [h = 0, m = 0] = value.split(':').map(Number);
      return h * 60 + m;
    })
    .refine((m) => m % TIME_STEP_MINUTES === 0, 'Use the hour or the half hour.');
}

/** Minutes after midnight as a time field's "HH:MM"; closing at midnight (1440) is "00:00". */
export function minuteToTimeInput(minute: number): string {
  const m = minute % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
