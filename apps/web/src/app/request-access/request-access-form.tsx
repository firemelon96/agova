'use client';

import {
  ACCESS_REQUEST_OFFERS,
  type AccessRequest,
  accessRequestSchema,
  type AccessRequestOffer,
} from '@agova/validation';
import { slugFromName } from '@agova/validation/slug';
import { zodResolver } from '@hookform/resolvers/zod';
import { Check, LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import { Controller, type Control, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { FormField } from '@/components/form-field';
import { marketingButton } from '@/components/marketing/styles';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { API_NETWORK_ERROR, apiErrorMessage, apiRequest } from '@/lib/api-client';
import { cn } from '@/lib/utils';

type FormValues = z.input<typeof accessRequestSchema>;
type FormControl = Control<FormValues, unknown, AccessRequest>;

const PLANS = [
  {
    value: 'BOOKING_PAGE',
    title: 'Booking page and widget',
    hint: 'Add booking to a website you have, or share a link.',
  },
  { value: 'WEBSITE', title: 'Website', hint: 'Get a website with booking built in.' },
] as const;

const PAYMONGO = [
  { value: 'YES', title: 'Yes', hint: 'You’ll link it yourself after you sign in.' },
  { value: 'NOT_YET', title: 'Not yet', hint: 'You can start without online deposits.' },
] as const;

const SEND_FAILED = 'Your request could not be sent. Please try again in a few minutes';
const inputClass = 'h-12 bg-card px-3.5 md:text-base';

export function RequestAccessForm({
  initialPlan,
  initialBusinessName,
  contactLink,
}: {
  initialPlan: AccessRequest['plan'];
  initialBusinessName: string;
  /** The mailto link to CONTACT_EMAIL; without one the form has nowhere to go. */
  contactLink: string | null;
}) {
  const [sent, setSent] = useState<AccessRequest | null>(null);
  const [error, setError] = useState<ReactNode>(null);
  const form = useForm<FormValues, unknown, AccessRequest>({
    resolver: zodResolver(accessRequestSchema),
    defaultValues: {
      plan: initialPlan,
      fullName: '',
      phone: '',
      email: '',
      businessName: initialBusinessName,
      slug: initialBusinessName && slugFromName(initialBusinessName),
      town: '',
      website: '',
      offers: [],
      // PayMongo and the consent start unanswered: they are the person's to give.
    },
  });
  const { control } = form;
  const pending = form.formState.isSubmitting;

  async function onSubmit(values: AccessRequest) {
    setError(null);
    try {
      const res = await apiRequest('/api/v1/access-requests', 'POST', values);
      if (res.ok) {
        setSent(values);
        window.scrollTo({ top: 0 });
        return;
      }
      setError(
        res.status < 500 ? (
          await apiErrorMessage(res)
        ) : (
          <span>
            {SEND_FAILED}
            {contactLink && (
              <>
                , or{' '}
                <a href={contactLink} className="font-medium underline underline-offset-4">
                  email us
                </a>
              </>
            )}
            .
          </span>
        ),
      );
    } catch {
      setError(API_NETWORK_ERROR);
    }
  }

  if (sent) return <RequestSent request={sent} />;

  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
      aria-busy={pending}
      className="grid gap-9"
    >
      <div className="grid gap-3">
        <h1 className="font-display text-[34px] leading-[1.08] font-bold tracking-[-0.03em] text-balance md:text-5xl">
          Request your pilot account
        </h1>
        <p className="max-w-[620px] text-lg text-muted-foreground">
          Tell us who you are and we’ll create your business on Kumpas. It takes about two minutes
          and costs nothing.
        </p>
      </div>
      {!contactLink && (
        <Notice tone="info">Requests are not open yet. Please check back soon.</Notice>
      )}

      <Group legend="Which plan do you want?">
        <ChoiceCards control={control} name="plan" choices={PLANS} />
        <p className="text-muted-foreground">
          Both are free during the pilot, and you can change later.
        </p>
      </Group>

      <Group legend="About you">
        <div className="grid gap-4.5 sm:grid-cols-2 sm:gap-x-4">
          <FormField
            control={control}
            name="fullName"
            label="Full name"
            autoComplete="name"
            required
            className={inputClass}
          />
          <FormField
            control={control}
            name="phone"
            label="Mobile number"
            type="tel"
            autoComplete="tel"
            placeholder="0917 555 0123"
            required
            className={inputClass}
          />
        </div>
        <FormField
          control={control}
          name="email"
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="you@business.com"
          hint="You’ll sign in to Kumpas with this email, as the owner."
          required
          className={inputClass}
        />
      </Group>

      <Group legend="About your business">
        <BusinessAndLink
          control={control}
          onName={(name) => {
            // The link follows the name until the person writes their own.
            if (!form.getFieldState('slug').isDirty) {
              form.resetField('slug', { defaultValue: name.trim() && slugFromName(name) });
            }
          }}
        />
        <div className="grid gap-4.5 sm:grid-cols-2 sm:gap-x-4">
          <FormField
            control={control}
            name="town"
            label="Town or city"
            placeholder="El Nido, Palawan"
            required
            className={inputClass}
          />
          <FormField
            control={control}
            name="website"
            label="Website or Facebook page (optional)"
            placeholder="https://"
            className={inputClass}
          />
        </div>
        <Offers control={control} />
      </Group>

      <Group legend="Do you have a PayMongo account?">
        <ChoiceCards control={control} name="paymongo" choices={PAYMONGO} />
        <p className="text-muted-foreground">
          Please don’t send passwords or PayMongo keys in this form. You add your keys yourself,
          inside Kumpas.
        </p>
      </Group>

      <Controller
        control={control}
        name="consent"
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid} className="gap-2">
            <div className="flex items-start gap-3">
              <Checkbox
                id="consent"
                ref={field.ref}
                checked={field.value ?? false}
                onCheckedChange={(checked) => field.onChange(checked === true)}
                onBlur={field.onBlur}
                aria-invalid={fieldState.invalid}
                aria-describedby={fieldState.error ? 'consent-error' : undefined}
                className="mt-0.5 size-5"
              />
              <span>
                <label htmlFor="consent" className="cursor-pointer">
                  Kumpas may use these details to set up my account and contact me about it.
                </label>{' '}
                See{' '}
                <Link
                  href="/privacy"
                  target="_blank"
                  className="font-medium text-primary underline underline-offset-4"
                >
                  Privacy
                </Link>
                .
              </span>
            </div>
            <FieldError id="consent-error" errors={[fieldState.error]} />
          </Field>
        )}
      />

      {error && <Notice tone="error">{error}</Notice>}
      <Button
        type="submit"
        disabled={pending || !contactLink}
        className={cn(marketingButton, 'h-13 w-full px-7 sm:w-fit')}
      >
        {pending && <LoaderCircle aria-hidden="true" className="animate-spin" />}
        {pending ? 'Sending…' : 'Send request'}
      </Button>
    </form>
  );
}

function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-3.5 font-display text-[22px] leading-7 font-bold">{legend}</legend>
      <div className="grid gap-4.5">{children}</div>
    </fieldset>
  );
}

/** Two answers as cards, one of which can be picked. Named by the group's legend. */
function ChoiceCards({
  control,
  name,
  choices,
}: {
  control: FormControl;
  name: 'plan' | 'paymongo';
  choices: readonly { value: string; title: string; hint: string }[];
}) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <div className="grid gap-2">
          <div className="grid gap-4 sm:grid-cols-2">
            {choices.map((choice, i) => (
              <label
                key={choice.value}
                className="flex cursor-pointer items-start gap-3 rounded-[10px] border border-input bg-card px-4 py-3.5 has-checked:border-primary has-checked:ring-1 has-checked:ring-primary has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
              >
                <input
                  type="radio"
                  ref={i === 0 ? field.ref : undefined}
                  name={name}
                  value={choice.value}
                  checked={field.value === choice.value}
                  onChange={() => field.onChange(choice.value)}
                  onBlur={field.onBlur}
                  aria-describedby={fieldState.error ? `${name}-error` : undefined}
                  className="mt-0.5 size-5 shrink-0 accent-primary outline-none"
                />
                <span className="min-w-0">
                  <b className="block font-semibold">{choice.title}</b>
                  <span className="text-[15px] text-muted-foreground">{choice.hint}</span>
                </span>
              </label>
            ))}
          </div>
          <FieldError id={`${name}-error`} errors={[fieldState.error]} />
        </div>
      )}
    />
  );
}

function BusinessAndLink({
  control,
  onName,
}: {
  control: FormControl;
  onName: (name: string) => void;
}) {
  return (
    <>
      <Controller
        control={control}
        name="businessName"
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid} className="gap-2">
            <FieldLabel htmlFor="businessName">Business name</FieldLabel>
            <Input
              {...field}
              id="businessName"
              autoComplete="organization"
              required
              onChange={(e) => {
                field.onChange(e);
                onName(e.target.value);
              }}
              aria-invalid={fieldState.invalid}
              aria-describedby={fieldState.error ? 'businessName-error' : undefined}
              className={inputClass}
            />
            <FieldError id="businessName-error" errors={[fieldState.error]} />
          </Field>
        )}
      />
      <Controller
        control={control}
        name="slug"
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid} className="gap-2">
            <FieldLabel htmlFor="slug">Your booking page link</FieldLabel>
            <div className="flex items-center overflow-hidden rounded-md border border-input bg-muted focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50">
              <span className="shrink-0 pr-2 pl-2.5 text-[15px] text-muted-foreground sm:pl-3.5 sm:text-base">
                getkumpas.com/b/
              </span>
              <Input
                {...field}
                id="slug"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                required
                aria-invalid={fieldState.invalid}
                aria-describedby={fieldState.error ? 'slug-hint slug-error' : 'slug-hint'}
                className="h-[46px] rounded-none border-0 bg-card shadow-none focus-visible:ring-0 md:text-base dark:bg-card"
              />
            </div>
            <FieldDescription id="slug-hint" className="text-sm">
              Small letters, numbers and dashes. If it is taken, we’ll suggest another.
            </FieldDescription>
            <FieldError id="slug-error" errors={[fieldState.error]} />
          </Field>
        )}
      />
    </>
  );
}

function Offers({ control }: { control: FormControl }) {
  return (
    <Controller
      control={control}
      name="offers"
      render={({ field }) => (
        <div role="group" aria-labelledby="offers-label" className="grid gap-2">
          <span id="offers-label" className="text-sm font-medium">
            What do you offer? (optional)
          </span>
          <div className="flex flex-wrap gap-2">
            {(Object.entries(ACCESS_REQUEST_OFFERS) as [AccessRequestOffer, string][]).map(
              ([offer, label]) => (
                <label
                  key={offer}
                  className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md border border-input bg-card px-3.5"
                >
                  <Checkbox
                    checked={field.value.includes(offer)}
                    onCheckedChange={(checked) =>
                      field.onChange(
                        checked === true
                          ? [...field.value, offer]
                          : field.value.filter((o) => o !== offer),
                      )
                    }
                    onBlur={field.onBlur}
                  />
                  {label}
                </label>
              ),
            )}
          </div>
        </div>
      )}
    />
  );
}

function RequestSent({ request }: { request: AccessRequest }) {
  const plan = PLANS.find((p) => p.value === request.plan)?.title;
  const rows = [
    ['Your booking page link', `getkumpas.com/b/${request.slug}`],
    ['Price during the pilot', 'Free'],
  ];
  return (
    <div className="grid justify-items-start gap-4">
      <span
        aria-hidden="true"
        className="flex size-16 items-center justify-center rounded-full bg-info-subtle text-info-text"
      >
        <Check className="size-8" strokeWidth={3} />
      </span>
      <h1
        // The form it replaces had the focus; a screen reader then reads the outcome.
        ref={(heading) => heading?.focus()}
        tabIndex={-1}
        className="font-display text-[32px] leading-[1.1] font-bold tracking-tight outline-none md:text-[40px]"
      >
        Request sent
      </h1>
      <p className="max-w-[560px] text-lg wrap-anywhere">
        Thanks, {request.fullName.split(/\s+/)[0]}. We’ll set up{' '}
        <b className="font-semibold">{request.businessName}</b> on the {plan} plan and email you at{' '}
        <b className="font-semibold">{request.email}</b>.
      </p>
      <dl className="mt-2 w-full border-t">
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 border-b py-3"
          >
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-semibold wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
      <Link
        href="/#how"
        className="flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline"
      >
        Back to How it works
      </Link>
    </div>
  );
}
