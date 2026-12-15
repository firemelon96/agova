'use client';

import {
  WEBSITE_ABOUT_MAX_LENGTH,
  WEBSITE_ANSWER_MAX_LENGTH,
  WEBSITE_HEADLINE_MAX_LENGTH,
  WEBSITE_PHOTO_ALT_MAX_LENGTH,
  WEBSITE_MAX_QUESTIONS,
  WEBSITE_MAX_QUOTES,
  WEBSITE_QUESTION_MAX_LENGTH,
  WEBSITE_QUOTE_DETAIL_MAX_LENGTH,
  WEBSITE_QUOTE_MAX_LENGTH,
  WEBSITE_QUOTE_NAME_MAX_LENGTH,
  WEBSITE_TAGLINE_MAX_LENGTH,
  websiteContentSchema,
  websiteResponseSchema,
  type WebsiteContent,
  type WebsiteResponse,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Controller, useFieldArray, useForm, type Control, type Path } from 'react-hook-form';
import type { z } from 'zod';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormField } from '@/components/form-field';
import { FormTextarea } from '@/components/form-textarea';
import { Notice } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { FieldLegend, FieldSet } from '@/components/ui/field';
import { API_GENERIC_ERROR, apiErrorMessage, apiRequest } from '@/lib/api-client';
import { notify } from '@/lib/notify';
import { BRAND_COLOURS, FONT_PAIRINGS, websiteStatus } from '@/lib/website';
import { PublicPageLink } from '../public-page-link';
import { SiteImagePicker } from './site-image-picker';
import { TabLink } from './website-tabs';

type Values = z.input<typeof websiteContentSchema>;
type Busy = 'save' | 'publish' | 'unpublish' | null;

interface WebsiteEditorProps {
  organizationId: string;
  businessName: string;
  initial: WebsiteResponse;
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
  return (
    <div className="grid gap-8">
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
        className="grid gap-4 rounded-lg border p-4"
        data-testid="website-status"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="website-status-heading" className="font-semibold">
            Status
          </h3>
          <Badge variant={status.variant} data-testid="website-status-badge">
            {status.label}
          </Badge>
        </div>
        {site.live && slug ? (
          <div className="grid gap-1 text-sm">
            <p className="text-muted-foreground">Your website is live at:</p>
            <PublicPageLink slug={slug} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {site.link
              ? `Once published, your website shows at your booking page address, ${site.link}, in place of the trip list.`
              : 'Your business has no public address yet. Ask the Kumpas team to set one before you publish.'}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link href={`/o/${organizationId}/website/preview`} data-testid="website-preview-link">
              <Eye aria-hidden="true" />
              Preview draft
            </Link>
          </Button>
          {canEdit && (
            <Button
              type="button"
              onClick={() => void publish()}
              disabled={busy !== null || !site.link}
              data-testid="website-publish"
            >
              {busy === 'publish'
                ? 'Publishing…'
                : site.live
                  ? 'Publish changes'
                  : 'Publish website'}
            </Button>
          )}
          {canManage && site.live && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmUnpublish(true)}
              disabled={busy !== null}
              data-testid="website-unpublish"
            >
              Unpublish
            </Button>
          )}
        </div>
        {dirty && canEdit && (
          <p className="text-xs text-muted-foreground">
            The preview shows your saved draft. Save to see your latest changes.
          </p>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </section>

      {removable && (
        <section
          aria-labelledby="website-pictures-heading"
          className="grid gap-4 rounded-lg border p-4"
          data-testid="website-pictures-off-plan"
        >
          <h3 id="website-pictures-heading" className="font-semibold">
            Pictures
          </h3>
          <p className="text-sm text-muted-foreground">
            Your website is not shown on your plan, and its pictures are kept for when you move
            back. You can remove any of them: a removed picture is deleted.
          </p>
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
        </section>
      )}

      <form
        method="post"
        noValidate
        onSubmit={(e) => void form.handleSubmit(save)(e)}
        aria-busy={busy !== null}
        className="grid gap-8"
      >
        {/* A disabled fieldset disables every field in it, for staff and other plans. */}
        <fieldset disabled={!canEdit} className="grid min-w-0 gap-8">
          <FieldSet>
            <FieldLegend>Look</FieldLegend>
            <ChoiceGroup
              control={control}
              name="brandColour"
              legend="Brand colour"
              choices={Object.entries(BRAND_COLOURS).map(([value, colour]) => ({
                value,
                label: colour.label,
                swatch: colour.base,
              }))}
            />
            <ChoiceGroup
              control={control}
              name="fontPairing"
              legend="Fonts"
              choices={Object.entries(FONT_PAIRINGS).map(([value, pairing]) => ({
                value,
                label: pairing.label,
                hint: pairing.description,
              }))}
            />
            <SiteImagePicker
              {...picker}
              slot="logo"
              label="logo"
              image={images.logo}
              hint="Shown beside your business name at the top of every page. A PNG with a clear background looks best."
            />
          </FieldSet>

          <FieldSet>
            <FieldLegend>Cover</FieldLegend>
            <div className="grid gap-5">
              <FormField
                control={control}
                name="cover.headline"
                label="Headline"
                maxLength={WEBSITE_HEADLINE_MAX_LENGTH}
                required
                hint="The first thing guests read, in large letters."
              />
              <FormField
                control={control}
                name="cover.tagline"
                label="Tagline"
                maxLength={WEBSITE_TAGLINE_MAX_LENGTH}
                hint="One line under the headline. Leave it empty to leave it out."
              />
              <SiteImagePicker
                {...picker}
                slot="cover"
                label="cover photo"
                image={images.cover}
                hint="Shown behind your headline, darkened so the text stays readable. Use a wide photo, at least 1,600 pixels across."
              />
            </div>
          </FieldSet>

          <SectionBlock control={control} name="about.enabled" legend={`About ${businessName}`}>
            <FormTextarea
              control={control}
              name="about.body"
              label="About text"
              rows={6}
              maxLength={WEBSITE_ABOUT_MAX_LENGTH}
              hint="Who you are and what makes your trips worth booking."
            />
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
          </SectionBlock>

          <SectionBlock control={control} name="trips.enabled" legend="Trips">
            <p className="text-sm text-muted-foreground">
              Your published trips show here, with their prices and booking buttons. Change them
              under{' '}
              <Link href={`/o/${organizationId}/services`} className="underline underline-offset-4">
                Services
              </Link>
              .
            </p>
          </SectionBlock>

          <QuotesBlock control={control} />
          <QuestionsBlock control={control} />

          <SectionBlock control={control} name="policies.enabled" legend="Before you go">
            <PublicPageNote organizationId={organizationId}>
              Your cancellation policy and what to bring
            </PublicPageNote>
          </SectionBlock>

          <SectionBlock control={control} name="contact.enabled" legend="Contact">
            <PublicPageNote organizationId={organizationId}>
              Your phone, email, location with its map link, and social links
            </PublicPageNote>
          </SectionBlock>

          {canEdit && (
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={busy !== null || !dirty} data-testid="website-save">
                {busy === 'save' ? 'Saving…' : 'Save draft'}
              </Button>
              <span className="text-xs text-muted-foreground">
                {dirty ? 'You have unsaved changes.' : 'All changes saved.'}
              </span>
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

function PublicPageNote({
  organizationId,
  children,
}: {
  organizationId: string;
  children: ReactNode;
}) {
  return (
    <p className="text-sm text-muted-foreground">
      {children}, from your{' '}
      <TabLink
        href={`/o/${organizationId}/website?tab=details`}
        tab="details"
        className="underline underline-offset-4"
      >
        Business details
      </TabLink>
      . Nothing shows when they are empty.
    </p>
  );
}

/** A section of the preset that can be turned on or off; its content is kept while it is off. */
function SectionBlock({
  control,
  name,
  legend,
  children,
}: {
  control: Control<Values, unknown, WebsiteContent>;
  name: Path<Values> & `${string}.enabled`;
  legend: string;
  children: ReactNode;
}) {
  const id = name.replace('.', '-');
  return (
    <FieldSet>
      <FieldLegend>{legend}</FieldLegend>
      <Controller
        control={control}
        name={name}
        render={({ field }) => (
          <label htmlFor={id} className="flex w-fit cursor-pointer items-center gap-2 text-sm">
            <Checkbox
              id={id}
              checked={field.value === true}
              onCheckedChange={(checked) => field.onChange(checked === true)}
              onBlur={field.onBlur}
            />
            Show on the website
          </label>
        )}
      />
      {children}
    </FieldSet>
  );
}

interface Choice {
  value: string;
  label: string;
  swatch?: string;
  hint?: string;
}

/** Radio choices drawn as cards; keyboard users move between them with the arrow keys. */
function ChoiceGroup({
  control,
  name,
  legend,
  choices,
}: {
  control: Control<Values, unknown, WebsiteContent>;
  name: 'brandColour' | 'fontPairing';
  legend: string;
  choices: Choice[];
}) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">{legend}</legend>
          <div className="flex flex-wrap gap-2">
            {choices.map((choice) => (
              <label
                key={choice.value}
                className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-accent/40 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50 has-disabled:cursor-not-allowed has-disabled:opacity-70"
              >
                <input
                  type="radio"
                  name={name}
                  value={choice.value}
                  checked={field.value === choice.value}
                  onChange={() => field.onChange(choice.value)}
                  onBlur={field.onBlur}
                  className="sr-only"
                />
                {choice.swatch && (
                  <span
                    aria-hidden="true"
                    className="size-5 rounded-full border"
                    style={{ backgroundColor: choice.swatch }}
                  />
                )}
                <span className="grid">
                  <span className="font-medium">{choice.label}</span>
                  {choice.hint && (
                    <span className="text-xs text-muted-foreground">{choice.hint}</span>
                  )}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    />
  );
}

function QuotesBlock({ control }: { control: Control<Values, unknown, WebsiteContent> }) {
  const quotes = useFieldArray({ control, name: 'quotes.items' });
  return (
    <SectionBlock control={control} name="quotes.enabled" legend="What guests say">
      <p className="text-sm text-muted-foreground">
        Quotes from guests, shown as shared by you. Use only words guests agreed you can share, with
        the name they are happy to show.
      </p>
      {quotes.fields.length > 0 && (
        <ol className="grid gap-4">
          {quotes.fields.map((item, index) => (
            <li key={item.id} className="grid gap-3 rounded-md border p-3">
              <RowHeader label={`Quote ${index + 1}`} onRemove={() => quotes.remove(index)} />
              <FormTextarea
                control={control}
                name={`quotes.items.${index}.quote`}
                label="Quote"
                rows={3}
                maxLength={WEBSITE_QUOTE_MAX_LENGTH}
                required
              />
              <div className="grid gap-3 sm:grid-cols-2">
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
                  hint="Optional, such as where they are from or when they came."
                />
              </div>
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
    </SectionBlock>
  );
}

function QuestionsBlock({ control }: { control: Control<Values, unknown, WebsiteContent> }) {
  const questions = useFieldArray({ control, name: 'faq.items' });
  return (
    <SectionBlock control={control} name="faq.enabled" legend="Questions">
      {questions.fields.length > 0 && (
        <ol className="grid gap-4">
          {questions.fields.map((item, index) => (
            <li key={item.id} className="grid gap-3 rounded-md border p-3">
              <RowHeader label={`Question ${index + 1}`} onRemove={() => questions.remove(index)} />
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
                rows={3}
                maxLength={WEBSITE_ANSWER_MAX_LENGTH}
                required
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
    </SectionBlock>
  );
}

function RowHeader({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <p className="text-sm font-medium">{label}</p>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={onRemove}
        aria-label={`Remove ${label.toLowerCase()}`}
      >
        <Trash2 aria-hidden="true" />
      </Button>
    </div>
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
