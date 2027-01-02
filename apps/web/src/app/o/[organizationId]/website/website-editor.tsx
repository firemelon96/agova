'use client';

import {
  WEBSITE_ABOUT_MAX_LENGTH,
  WEBSITE_ADVICE_MAX_LENGTH,
  WEBSITE_ANSWER_MAX_LENGTH,
  WEBSITE_DIRECTIONS_MAX_LENGTH,
  WEBSITE_GROUP_SIZE_MAX_LENGTH,
  WEBSITE_HEADLINE_MAX_LENGTH,
  WEBSITE_MAX_COMPARED_TRIPS,
  WEBSITE_PHOTO_ALT_MAX_LENGTH,
  WEBSITE_MAX_QUESTIONS,
  WEBSITE_MAX_QUOTES,
  WEBSITE_QUESTION_MAX_LENGTH,
  WEBSITE_QUOTE_DETAIL_MAX_LENGTH,
  WEBSITE_QUOTE_MAX_LENGTH,
  WEBSITE_QUOTE_NAME_MAX_LENGTH,
  WEBSITE_SINCE_MAX_LENGTH,
  WEBSITE_TAGLINE_MAX_LENGTH,
  websiteContentSchema,
  websiteResponseSchema,
  type WebsiteContent,
  type WebsiteResponse,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { Check, Copy, Eye, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { Controller, useFieldArray, useForm, type Control, type Path } from 'react-hook-form';
import type { z } from 'zod';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormField } from '@/components/form-field';
import { FormTextarea } from '@/components/form-textarea';
import { Notice } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { API_GENERIC_ERROR, apiErrorMessage, apiRequest } from '@/lib/api-client';
import { notify } from '@/lib/notify';
import { BRAND_COLOURS, FONT_PAIRINGS, websiteStatus } from '@/lib/website';
import { SiteImagePicker } from './site-image-picker';
import { TabLink } from './website-tabs';

type Values = z.input<typeof websiteContentSchema>;
type Busy = 'save' | 'publish' | 'unpublish' | null;

interface Trip {
  id: string;
  name: string;
}

interface WebsiteEditorProps {
  organizationId: string;
  businessName: string;
  initial: WebsiteResponse;
  /** The business's published trips, to pick from; null when they could not be loaded. */
  trips: readonly Trip[] | null;
  /** The owner and admins (`settings:manage`); staff read the website only. */
  canManage: boolean;
  /** Off the Website plan: how to ask the Kumpas team for it (`WebsiteRequest`). */
  request?: ReactNode;
}

/**
 * The website editor (ADR-0017 step 5). Saving changes the draft only; publishing saves any
 * changes first, then shows the draft at the business's address. The API checks role, plan and
 * every field again.
 */
export function WebsiteEditor({
  organizationId,
  businessName,
  initial,
  trips,
  canManage,
  request,
}: WebsiteEditorProps) {
  const router = useRouter();
  const [site, setSite] = useState<WebsiteResponse>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [confirmUnpublish, setConfirmUnpublish] = useState(false);
  const form = useForm<Values, unknown, WebsiteContent>({
    resolver: zodResolver(websiteContentSchema),
    defaultValues: initial.draft,
    mode: 'onTouched',
  });
  const onPlan = site.plan === 'WEBSITE';
  const canEdit = canManage && onPlan;
  const base = `/api/v1/organizations/${organizationId}/website` as const;
  const slug = site.link?.replace(/^\/b\//, '') ?? null;
  const status = websiteStatus(site);
  const dirty = form.formState.isDirty;
  const images = site.draftImages;
  /** A picture changed: the answer carries the site, while the form keeps its unsaved text. */
  const pictureChanged = (next: WebsiteResponse) => {
    setSite(next);
    router.refresh();
  };
  const picker = { organizationId, canEdit, onChange: pictureChanged } as const;
  // Off the Website plan the form is locked, but the owner and admins can still take pictures away.
  const removable = !onPlan && canManage && Object.values(images).some((image) => image !== null);

  /** Calls the API; on success shows its answer, otherwise the error. */
  async function call(
    path: '/draft' | '/publish' | '/unpublish',
    method: 'PUT' | 'POST',
    body?: WebsiteContent,
  ): Promise<boolean> {
    setError(null);
    try {
      const res = await apiRequest(`${base}${path}`, method, body);
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return false;
      }
      const parsed = websiteResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        setError(API_GENERIC_ERROR);
        return false;
      }
      setSite(parsed.data);
      form.reset(parsed.data.draft);
      router.refresh();
      return true;
    } catch {
      notify.networkError();
      return false;
    }
  }

  async function save(values: WebsiteContent) {
    setBusy('save');
    if (await call('/draft', 'PUT', values)) notify.success('Draft saved.');
    setBusy(null);
  }

  async function publish() {
    setBusy('publish');
    let ready = !dirty;
    // Unsaved changes are saved first, so what is published is what the form shows.
    if (dirty) {
      await form.handleSubmit(async (values) => {
        ready = await call('/draft', 'PUT', values);
      })();
    }
    if (ready && (await call('/publish', 'POST'))) {
      notify.success(site.live ? 'Changes published.' : 'Website published.');
    }
    setBusy(null);
  }

  async function unpublish() {
    setBusy('unpublish');
    if (await call('/unpublish', 'POST')) {
      setConfirmUnpublish(false);
      notify.success('Website unpublished.');
    }
    setBusy(null);
  }

  const control = form.control;
  const publishLabel =
    busy === 'publish' ? 'Publishing…' : site.live ? 'Publish changes' : 'Publish website';
  return (
    <div className="grid gap-6">
      {!onPlan && (
        <div className="grid gap-3">
          <Notice tone="info">
            Your plan is Booking page and widget. A website comes with the Website plan, which the
            Kumpas team switches on. Your draft is kept, and your booking page works as before.
          </Notice>
          {request}
        </div>
      )}
      {onPlan && !canManage && (
        <Notice tone="info">Only the owner and admins can change the website.</Notice>
      )}

      <section
        aria-labelledby="website-status-heading"
        className="grid gap-4 rounded-xl border bg-card p-6"
        data-testid="website-status"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid min-w-0 gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="website-status-heading" className="font-semibold">
                Your website
              </h2>
              <Badge variant={status.variant} data-testid="website-status-badge">
                {status.label}
              </Badge>
            </div>
            {site.live && slug ? (
              <SiteLink path={`/b/${slug}`} />
            ) : (
              <p className="text-sm text-muted-foreground">
                {site.link
                  ? `Once published, your website shows at your booking page address, ${site.link}, in place of the trip list.`
                  : 'Your business has no public address yet. Ask the Kumpas team to set one before you publish.'}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link
                href={`/o/${organizationId}/website/preview`}
                data-testid="website-preview-link"
              >
                <Eye aria-hidden="true" />
                Preview
              </Link>
            </Button>
            {canManage && site.live && (
              <Button
                type="button"
                variant="outline"
                className="border-destructive/30 text-destructive hover:bg-destructive/5 hover:text-destructive"
                onClick={() => setConfirmUnpublish(true)}
                disabled={busy !== null}
                data-testid="website-unpublish"
              >
                Unpublish
              </Button>
            )}
            {canEdit && (
              <Button
                type="button"
                onClick={() => void publish()}
                disabled={busy !== null || !site.link}
                data-testid="website-publish"
              >
                {publishLabel}
              </Button>
            )}
          </div>
        </div>
        {dirty && canEdit && (
          <p className="text-xs text-muted-foreground">
            The preview shows your saved draft. Save to see your latest changes.
          </p>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </section>

      {removable && (
        <Section
          id="website-pictures"
          title="Pictures"
          description="Your website is not shown on your plan, and its pictures are kept for when you move back. You can remove any of them: a removed picture is deleted."
          data-testid="website-pictures-off-plan"
        >
          <div className="grid gap-6 sm:grid-cols-2">
            {(
              [
                ['logo', 'logo'],
                ['cover', 'cover photo'],
                ['about', 'about photo'],
              ] as const
            ).map(
              ([slot, label]) =>
                images[slot] && (
                  <SiteImagePicker
                    key={slot}
                    {...picker}
                    canEdit={false}
                    removeOnly
                    slot={slot}
                    label={label}
                    image={images[slot]}
                    hint=""
                  />
                ),
            )}
          </div>
        </Section>
      )}

      <form
        method="post"
        noValidate
        onSubmit={(e) => void form.handleSubmit(save)(e)}
        aria-busy={busy !== null}
        className="grid gap-6"
      >
        {/* A disabled fieldset disables every field in it, for staff and other plans. */}
        <fieldset disabled={!canEdit} className="grid min-w-0 gap-6">
          <Section
            id="website-look"
            title="Look"
            description="Brand colour, from a palette that keeps text readable."
          >
            <ColourChoice control={control} />
            <FontChoice control={control} />
            <SiteImagePicker
              {...picker}
              slot="logo"
              label="logo"
              image={images.logo}
              hint="Shown beside your business name at the top of every page. A PNG with a clear background looks best."
            />
          </Section>

          <Section id="website-cover" title="Cover">
            <div className="grid items-start gap-6 md:grid-cols-2">
              <div className="grid gap-4">
                <FormField
                  control={control}
                  name="cover.headline"
                  label="Headline"
                  maxLength={WEBSITE_HEADLINE_MAX_LENGTH}
                  required
                  hint="The first thing guests read, in large letters."
                />
                <FormTextarea
                  control={control}
                  name="cover.tagline"
                  label="Introduction"
                  rows={4}
                  maxLength={WEBSITE_TAGLINE_MAX_LENGTH}
                  hint="One or two plain sentences: who you are, what you do and where. Search engines and AI answers quote it. Leave it empty and we name your trips' activities instead."
                />
              </div>
              <SiteImagePicker
                {...picker}
                slot="cover"
                label="cover photo"
                image={images.cover}
                hint="Shown beside your headline, or smaller when a featured trip has its own photo or video. The sides may be cut off, so keep what matters in the middle. At least 1,600 pixels across."
              />
            </div>
          </Section>

          <Section
            id="website-trips"
            title="Trips"
            description="Your published trips, read live: nothing to fill in."
            toggle={<ShowSwitch control={control} name="trips.enabled" section="Trips" />}
          >
            <p className="text-sm text-muted-foreground">
              Your published trips show here, each with its photo, price and Book button. Change
              them under{' '}
              <Link href={`/o/${organizationId}/services`} className="underline underline-offset-4">
                Services
              </Link>
              .
            </p>
          </Section>

          <Section
            id="website-facts"
            title="At a glance"
            description="A short list of facts. What you do, where you are, your prices and how to pay come from your trips and details."
            toggle={<ShowSwitch control={control} name="facts.enabled" section="At a glance" />}
          >
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <FormField
                control={control}
                name="facts.since"
                label="Since"
                maxLength={WEBSITE_SINCE_MAX_LENGTH}
                hint="Such as “2012, family-run”."
              />
              <FormField
                control={control}
                name="facts.groupSize"
                label="Group size"
                maxLength={WEBSITE_GROUP_SIZE_MAX_LENGTH}
                hint="Such as “Up to 20 guests on a boat”."
              />
            </div>
          </Section>

          <Section
            id="website-compare"
            title="Which tour should you choose?"
            description="A table that helps guests choose: length, times, good to know and price, from your trips."
            toggle={
              <ShowSwitch
                control={control}
                name="compare.enabled"
                section="Which tour should you choose?"
              />
            }
          >
            <FormField
              control={control}
              name="compare.advice"
              label="Your advice"
              maxLength={WEBSITE_ADVICE_MAX_LENGTH}
              hint="Such as “First time in El Nido? Take Tour A. Short on time? The sunrise kayak is back by 08:30.”"
            />
            <ComparePicker control={control} trips={trips} />
          </Section>

          <Section
            id="website-about"
            title="About"
            description="Your story, in your words."
            toggle={<ShowSwitch control={control} name="about.enabled" section="About" />}
          >
            <div className="grid items-start gap-6 md:grid-cols-2">
              <FormTextarea
                control={control}
                name="about.body"
                label={`About ${businessName}`}
                rows={8}
                maxLength={WEBSITE_ABOUT_MAX_LENGTH}
                hint="Who you are and what makes your trips worth booking."
              />
              <div className="grid gap-4">
                <SiteImagePicker
                  {...picker}
                  slot="about"
                  label="about photo"
                  image={images.about}
                  hint="Shown beside your about text: your team, your boat or your place."
                />
                <FormField
                  control={control}
                  name="about.photoAlt"
                  label="What the photo shows"
                  maxLength={WEBSITE_PHOTO_ALT_MAX_LENGTH}
                  hint="Read aloud to guests who use a screen reader, such as “Our crew on the boat at Bacuit Bay”. Saved with your draft."
                />
              </div>
            </div>
          </Section>

          <QuotesBlock control={control} />
          <QuestionsBlock control={control} />

          <Section
            id="website-policies"
            title="Policies and contact"
            description="From Business details, so nothing is typed twice. Nothing shows when they are empty."
          >
            <div className="grid gap-3">
              <ShowRow
                control={control}
                name="policies.enabled"
                label="Before you go"
                hint="Your cancellation policy and what to bring."
              />
              <ShowRow
                control={control}
                name="contact.enabled"
                label="Contact"
                hint="Your phone, email, location with its map link, and social links."
              />
            </div>
            <FormTextarea
              control={control}
              name="contact.directions"
              label="How to find you"
              rows={3}
              maxLength={WEBSITE_DIRECTIONS_MAX_LENGTH}
              hint="In words, such as “On the sand at Corong-Corong beach, about 10 minutes by tricycle from El Nido town.”"
            />
            <TabLink
              href={`/o/${organizationId}/website?tab=details`}
              tab="details"
              className="w-fit text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
              Edit business details
            </TabLink>
          </Section>

          {canEdit && (
            <div
              className="sticky bottom-4 z-10 flex flex-wrap items-center justify-end gap-3 rounded-xl border bg-card/95 p-3 shadow-sm backdrop-blur supports-[backdrop-filter]:bg-card/80"
              data-testid="website-actions"
            >
              <span aria-live="polite" className="mr-auto text-xs text-muted-foreground">
                {dirty ? 'You have unsaved changes.' : 'All changes saved.'}
              </span>
              <Button
                type="submit"
                variant="outline"
                disabled={busy !== null || !dirty}
                data-testid="website-save"
              >
                {busy === 'save' ? 'Saving…' : 'Save draft'}
              </Button>
              <Button
                type="button"
                onClick={() => void publish()}
                disabled={busy !== null || !site.link}
              >
                {publishLabel}
              </Button>
            </div>
          )}
        </fieldset>
      </form>

      <ConfirmDialog
        open={confirmUnpublish}
        onOpenChange={setConfirmUnpublish}
        title="Unpublish your website?"
        description="Guests will see your trip list at your booking page address again. Your website is kept, and you can publish it again at any time."
        confirmLabel="Unpublish"
        pending={busy === 'unpublish'}
        onConfirm={() => void unpublish()}
      />
    </div>
  );
}

type FormControl = Control<Values, unknown, WebsiteContent>;
type SectionFlag = Path<Values> & `${string}.enabled`;

/** One of the editor's cards: a heading, a line on what it holds, and its Show switch. */
function Section({
  id,
  title,
  description,
  toggle,
  children,
  ...props
}: {
  id: string;
  title: string;
  description?: string;
  toggle?: ReactNode;
  children: ReactNode;
  'data-testid'?: string;
}) {
  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="grid min-w-0 gap-4 rounded-xl border bg-card p-6"
      {...props}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <h2 id={`${id}-heading`} className="font-semibold">
            {title}
          </h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {toggle}
      </div>
      {children}
    </section>
  );
}

/** A section's Show switch: off keeps its content but leaves it off the website. */
function ShowSwitch({
  control,
  name,
  section,
}: {
  control: FormControl;
  name: SectionFlag;
  section: string;
}) {
  const id = name.replace('.', '-');
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <div className="flex items-center gap-2">
          <Switch
            id={id}
            checked={field.value === true}
            onCheckedChange={(checked) => field.onChange(checked)}
            onBlur={field.onBlur}
            aria-label={`Show ${section} on the website`}
          />
          <label htmlFor={id} className="cursor-pointer text-sm font-medium" aria-hidden="true">
            Show
          </label>
        </div>
      )}
    />
  );
}

/** A Show switch with its own label, for a card that holds more than one section. */
function ShowRow({
  control,
  name,
  label,
  hint,
}: {
  control: FormControl;
  name: SectionFlag;
  label: string;
  hint: string;
}) {
  const id = name.replace('.', '-');
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
          <label htmlFor={id} className="grid cursor-pointer gap-0.5 text-sm">
            <span className="font-medium">Show {label}</span>
            <span className="text-muted-foreground">{hint}</span>
          </label>
          <Switch
            id={id}
            checked={field.value === true}
            onCheckedChange={(checked) => field.onChange(checked)}
            onBlur={field.onBlur}
          />
        </div>
      )}
    />
  );
}

/** The site's address once live, to open in a new tab or copy. */
function SiteLink({ path }: { path: string }) {
  const origin = useSyncExternalStore(
    noSubscription,
    () => window.location.origin,
    () => null,
  );
  const [copied, setCopied] = useState<boolean | 'failed'>(false);
  const url = origin ? `${origin}${path}` : path;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied('failed');
    }
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1 text-sm">
      <a
        href={path}
        target="_blank"
        rel="noopener"
        className="font-medium break-all text-primary underline-offset-4 hover:underline"
        data-testid="website-live-link"
      >
        {url.replace(/^https?:\/\//, '')}
      </a>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-8 text-muted-foreground"
        onClick={() => void copy()}
        aria-label="Copy link"
      >
        {copied === true ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      </Button>
      <span aria-live="polite" className="text-xs text-muted-foreground">
        {copied === true ? 'Copied' : copied === 'failed' ? 'Could not copy: select the link.' : ''}
      </span>
    </div>
  );
}

const noSubscription = () => () => undefined;

/** The brand colours as swatches; keyboard users move between them with the arrow keys. */
function ColourChoice({ control }: { control: FormControl }) {
  return (
    <Controller
      control={control}
      name="brandColour"
      render={({ field }) => (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Brand colour</legend>
          <div className="flex flex-wrap gap-4">
            {Object.entries(BRAND_COLOURS).map(([value, colour]) => (
              <label
                key={value}
                className="flex cursor-pointer flex-col items-center gap-1.5 text-xs font-medium has-disabled:cursor-not-allowed has-disabled:opacity-70"
              >
                <input
                  type="radio"
                  name="brandColour"
                  value={value}
                  checked={field.value === value}
                  onChange={() => field.onChange(value)}
                  onBlur={field.onBlur}
                  className="peer sr-only"
                />
                <span
                  aria-hidden="true"
                  className="size-10 rounded-full peer-checked:outline-2 peer-checked:outline-offset-2 peer-checked:outline-foreground peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring/50"
                  style={{ backgroundColor: colour.base }}
                />
                {colour.label}
              </label>
            ))}
          </div>
        </fieldset>
      )}
    />
  );
}

/** The font pairings as cards. */
function FontChoice({ control }: { control: FormControl }) {
  return (
    <Controller
      control={control}
      name="fontPairing"
      render={({ field }) => (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Fonts</legend>
          <div className="flex flex-wrap gap-3">
            {Object.entries(FONT_PAIRINGS).map(([value, pairing]) => (
              <label
                key={value}
                className="grid cursor-pointer rounded-xl border px-3.5 py-3 text-sm has-checked:border-primary has-checked:bg-primary/5 has-checked:ring-1 has-checked:ring-primary has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50 has-disabled:cursor-not-allowed has-disabled:opacity-70"
              >
                <input
                  type="radio"
                  name="fontPairing"
                  value={value}
                  checked={field.value === value}
                  onChange={() => field.onChange(value)}
                  onBlur={field.onBlur}
                  className="sr-only"
                />
                <span className="font-semibold">{pairing.label}</span>
                <span className="text-xs text-muted-foreground">{pairing.description}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    />
  );
}

/**
 * The trips to compare, as checkboxes. Trips picked before and no longer published are not
 * listed, and leave the picks with the next change.
 */
function ComparePicker({
  control,
  trips,
}: {
  control: FormControl;
  trips: readonly Trip[] | null;
}) {
  if (trips === null) {
    return (
      <Notice tone="error">We could not load your trips right now. Your picks are kept.</Notice>
    );
  }
  if (trips.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">Publish trips first, then pick them here.</p>
    );
  }
  return (
    <Controller
      control={control}
      name="compare.tripIds"
      render={({ field, fieldState }) => {
        const picked = (field.value ?? []).filter((id) => trips.some((trip) => trip.id === id));
        const full = picked.length >= WEBSITE_MAX_COMPARED_TRIPS;
        return (
          <fieldset className="grid min-w-0 gap-2" aria-describedby="compare-hint">
            <legend className="mb-2 text-sm font-medium">Trips to compare</legend>
            <p id="compare-hint" className="text-xs text-muted-foreground">
              {`Up to ${WEBSITE_MAX_COMPARED_TRIPS}, shown in the order you pick them. With none picked, the table shows all your trips when you have 2 to ${WEBSITE_MAX_COMPARED_TRIPS}, and is left out otherwise.`}
            </p>
            <ul className="grid max-h-72 gap-x-4 overflow-y-auto rounded-lg border p-2 sm:grid-cols-2">
              {trips.map((trip) => {
                const id = `compare-${trip.id}`;
                const checked = picked.includes(trip.id);
                return (
                  <li key={trip.id} className="flex min-w-0 items-center gap-2.5 px-1">
                    <Checkbox
                      id={id}
                      checked={checked}
                      disabled={!checked && full}
                      onBlur={field.onBlur}
                      onCheckedChange={(on) =>
                        field.onChange(
                          on === true
                            ? [...picked, trip.id]
                            : picked.filter((other) => other !== trip.id),
                        )
                      }
                    />
                    <label
                      htmlFor={id}
                      className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center text-sm break-words"
                    >
                      {trip.name}
                    </label>
                  </li>
                );
              })}
            </ul>
            <p role="status" className="text-xs text-muted-foreground">
              {picked.length} of {WEBSITE_MAX_COMPARED_TRIPS} picked
            </p>
            {fieldState.error?.message && (
              <p role="alert" className="text-sm text-destructive-text">
                {fieldState.error.message}
              </p>
            )}
          </fieldset>
        );
      }}
    />
  );
}

function QuotesBlock({ control }: { control: FormControl }) {
  const quotes = useFieldArray({ control, name: 'quotes.items' });
  return (
    <Section
      id="website-quotes"
      title="What guests say"
      description="Quotes you were given, shown as yours."
      toggle={<ShowSwitch control={control} name="quotes.enabled" section="What guests say" />}
    >
      <p className="text-sm text-muted-foreground">
        Use only words guests agreed you can share, with the name they are happy to show.
      </p>
      {quotes.fields.length > 0 && (
        <ol className="grid gap-4">
          {quotes.fields.map((item, index) => (
            <li
              key={item.id}
              className="grid gap-3 border-b pb-4 last:border-b-0 last:pb-0 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-start"
            >
              <FormTextarea
                control={control}
                name={`quotes.items.${index}.quote`}
                label="Quote"
                rows={2}
                maxLength={WEBSITE_QUOTE_MAX_LENGTH}
                required
              />
              <FormField
                control={control}
                name={`quotes.items.${index}.name`}
                label="Name"
                maxLength={WEBSITE_QUOTE_NAME_MAX_LENGTH}
                required
              />
              <FormField
                control={control}
                name={`quotes.items.${index}.detail`}
                label="Detail"
                maxLength={WEBSITE_QUOTE_DETAIL_MAX_LENGTH}
                hint="Optional, such as where they are from."
              />
              <RemoveButton label={`quote ${index + 1}`} onRemove={() => quotes.remove(index)} />
            </li>
          ))}
        </ol>
      )}
      <AddButton
        disabled={quotes.fields.length >= WEBSITE_MAX_QUOTES}
        onClick={() => quotes.append({ quote: '', name: '', detail: '' })}
        label="Add a quote"
        limit={`Up to ${WEBSITE_MAX_QUOTES} quotes.`}
      />
    </Section>
  );
}

function QuestionsBlock({ control }: { control: FormControl }) {
  const questions = useFieldArray({ control, name: 'faq.items' });
  return (
    <Section
      id="website-faq"
      title="FAQ"
      description="Questions guests ask."
      toggle={<ShowSwitch control={control} name="faq.enabled" section="FAQ" />}
    >
      {questions.fields.length > 0 && (
        <ol className="grid gap-4">
          {questions.fields.map((item, index) => (
            <li
              key={item.id}
              className="grid gap-3 border-b pb-4 last:border-b-0 last:pb-0 sm:grid-cols-[1fr_2fr_auto] sm:items-start"
            >
              <FormField
                control={control}
                name={`faq.items.${index}.question`}
                label="Question"
                maxLength={WEBSITE_QUESTION_MAX_LENGTH}
                required
              />
              <FormTextarea
                control={control}
                name={`faq.items.${index}.answer`}
                label="Answer"
                rows={2}
                maxLength={WEBSITE_ANSWER_MAX_LENGTH}
                required
              />
              <RemoveButton
                label={`question ${index + 1}`}
                onRemove={() => questions.remove(index)}
              />
            </li>
          ))}
        </ol>
      )}
      <AddButton
        disabled={questions.fields.length >= WEBSITE_MAX_QUESTIONS}
        onClick={() => questions.append({ question: '', answer: '' })}
        label="Add a question"
        limit={`Up to ${WEBSITE_MAX_QUESTIONS} questions.`}
      />
    </Section>
  );
}

/** Lines up with the row's fields below their labels on wide screens. */
function RemoveButton({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="w-fit text-muted-foreground sm:mt-7"
      onClick={onRemove}
      aria-label={`Remove ${label}`}
    >
      <Trash2 aria-hidden="true" />
      Remove
    </Button>
  );
}

function AddButton({
  disabled,
  onClick,
  label,
  limit,
}: {
  disabled: boolean;
  onClick: () => void;
  label: string;
  limit: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" size="sm" onClick={onClick} disabled={disabled}>
        <Plus aria-hidden="true" />
        {label}
      </Button>
      <span className="text-xs text-muted-foreground">{limit}</span>
    </div>
  );
}
