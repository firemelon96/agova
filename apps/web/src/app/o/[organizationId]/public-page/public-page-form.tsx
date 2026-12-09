'use client';

import {
  BRAND_LOOK_ALIKE_NAME,
  looksLikeBrand,
  organizationProfileFormSchema,
  organizationProfileResponseSchema,
  PROFILE_ADDRESS_MAX_LENGTH,
  PROFILE_DESCRIPTION_MAX_LENGTH,
  PROFILE_EMAIL_MAX_LENGTH,
  PROFILE_PHONE_MAX_LENGTH,
  PROFILE_POLICY_MAX_LENGTH,
  PROFILE_SLOGAN_MAX_LENGTH,
  PROFILE_URL_MAX_LENGTH,
  PROFILE_WHAT_TO_BRING_MAX_LENGTH,
  profileToFormValues,
  type OrganizationProfile,
  type OrganizationProfileFormValues,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { FormField } from '@/components/form-field';
import { FormTextarea } from '@/components/form-textarea';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { FieldLegend, FieldSet } from '@/components/ui/field';
import {
  API_GENERIC_ERROR,
  API_NETWORK_ERROR,
  apiErrorMessage,
  apiRequest,
} from '@/lib/api-client';

type Output = z.output<typeof organizationProfileFormSchema>;

interface PublicPageFormProps {
  organizationId: string;
  name: string;
  profile: OrganizationProfile;
  /** Owner and admins (`settings:manage`); staff see the settings read-only. */
  canEdit: boolean;
  /** Only the owner renames the business (owner decision, 2026-12-08). */
  canRename: boolean;
}

/**
 * The public page settings (owner decision, 2026-12-08; ADR-0012). The whole form is saved at
 * once; the API checks everything again and stores links in their normal form, which the form
 * then shows.
 */
export function PublicPageForm({
  organizationId,
  name,
  profile,
  canEdit,
  canRename,
}: PublicPageFormProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [savedName, setSavedName] = useState(name);
  const form = useForm<OrganizationProfileFormValues, unknown, Output>({
    resolver: zodResolver(organizationProfileFormSchema),
    defaultValues: profileToFormValues(name, profile),
  });
  const pending = form.formState.isSubmitting;

  async function onSubmit(values: Output) {
    setError(null);
    setSaved(false);
    if (values.name !== savedName && looksLikeBrand(values.name)) {
      form.setError('name', { message: BRAND_LOOK_ALIKE_NAME });
      return;
    }
    try {
      const res = await apiRequest(
        `/api/v1/organizations/${organizationId}/profile`,
        'PUT',
        values,
      );
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return;
      }
      const parsed = organizationProfileResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        setError(API_GENERIC_ERROR);
        return;
      }
      form.reset(profileToFormValues(parsed.data.name, parsed.data.profile));
      setSavedName(parsed.data.name);
      setSaved(true);
      router.refresh();
    } catch {
      setError(API_NETWORK_ERROR);
    }
  }

  const control = form.control;
  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
      aria-busy={pending}
      className="grid gap-8"
    >
      {!canEdit && (
        <Notice tone="info">Only the owner and admins can change the public page.</Notice>
      )}
      {/* A disabled fieldset disables every field in it, for staff. */}
      <fieldset disabled={!canEdit} className="grid min-w-0 gap-8">
        <FieldSet>
          <FieldLegend>About the business</FieldLegend>
          <div className="grid gap-5">
            <FormField
              control={control}
              name="name"
              label="Business name"
              maxLength={200}
              required
              readOnly={!canRename}
              className={canRename ? undefined : 'bg-muted text-muted-foreground'}
              hint={
                canRename
                  ? 'Your public page address stays the same when you rename the business.'
                  : 'Only the owner can change the business name.'
              }
            />
            <FormField
              control={control}
              name="slogan"
              label="Slogan"
              maxLength={PROFILE_SLOGAN_MAX_LENGTH}
              hint="One short line under your name."
            />
            <FormTextarea
              control={control}
              name="description"
              label="Description"
              rows={5}
              maxLength={PROFILE_DESCRIPTION_MAX_LENGTH}
              hint="Who you are and what makes your trips worth booking."
            />
          </div>
        </FieldSet>

        <FieldSet>
          <FieldLegend>Contact</FieldLegend>
          <div className="grid gap-5 sm:grid-cols-2">
            <FormField
              control={control}
              name="contactPhone"
              label="Phone"
              type="tel"
              autoComplete="tel"
              maxLength={PROFILE_PHONE_MAX_LENGTH}
            />
            <FormField
              control={control}
              name="contactEmail"
              label="Email"
              type="email"
              autoComplete="email"
              maxLength={PROFILE_EMAIL_MAX_LENGTH}
            />
            <FormField
              control={control}
              name="whatsappPhone"
              label="WhatsApp number"
              type="tel"
              maxLength={PROFILE_PHONE_MAX_LENGTH}
            />
            <FormField
              control={control}
              name="viberPhone"
              label="Viber number"
              type="tel"
              maxLength={PROFILE_PHONE_MAX_LENGTH}
            />
          </div>
        </FieldSet>

        <FieldSet>
          <FieldLegend>Location</FieldLegend>
          <div className="grid gap-5">
            <FormField
              control={control}
              name="address"
              label="Address"
              maxLength={PROFILE_ADDRESS_MAX_LENGTH}
              hint="Where guests meet you or find your office."
            />
            <FormField
              control={control}
              name="mapsUrl"
              label="Google Maps link"
              type="url"
              inputMode="url"
              maxLength={PROFILE_URL_MAX_LENGTH}
              placeholder="https://maps.app.goo.gl/…"
              hint="In Google Maps, choose Share, then Copy link."
            />
          </div>
        </FieldSet>

        <FieldSet>
          <FieldLegend>Website and social media</FieldLegend>
          <div className="grid gap-5">
            <FormField
              control={control}
              name="websiteUrl"
              label="Website"
              type="url"
              inputMode="url"
              maxLength={PROFILE_URL_MAX_LENGTH}
              placeholder="https://"
            />
            <FormField
              control={control}
              name="facebookUrl"
              label="Facebook page"
              type="url"
              inputMode="url"
              maxLength={PROFILE_URL_MAX_LENGTH}
              placeholder="https://www.facebook.com/…"
            />
            <FormField
              control={control}
              name="instagramUrl"
              label="Instagram"
              type="url"
              inputMode="url"
              maxLength={PROFILE_URL_MAX_LENGTH}
              placeholder="https://www.instagram.com/…"
            />
          </div>
        </FieldSet>

        <FieldSet>
          <FieldLegend>Booking policies</FieldLegend>
          <div className="grid gap-5">
            <FormTextarea
              control={control}
              name="cancellationPolicy"
              label="Cancellation policy"
              rows={4}
              maxLength={PROFILE_POLICY_MAX_LENGTH}
              hint="Shown to guests before they book."
            />
            <FormTextarea
              control={control}
              name="whatToBring"
              label="What to bring"
              rows={3}
              maxLength={PROFILE_WHAT_TO_BRING_MAX_LENGTH}
            />
          </div>
        </FieldSet>
      </fieldset>

      {error && <Notice tone="error">{error}</Notice>}
      {saved && !form.formState.isDirty && <Notice tone="success">Changes saved.</Notice>}
      {canEdit && (
        <div className="flex justify-end">
          <Button type="submit" disabled={pending}>
            {pending ? 'Please wait…' : 'Save changes'}
          </Button>
        </div>
      )}
    </form>
  );
}
