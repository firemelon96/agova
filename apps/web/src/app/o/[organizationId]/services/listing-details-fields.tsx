'use client';

import {
  AMENITY_GROUPS,
  BED_LABELS,
  BED_TYPES,
  BEDROOMS_MAX,
  BEDS_OF_A_TYPE_MAX,
  OTHER_RULES_MAX_LENGTH,
  type AccommodationFormOutput,
  type AccommodationFormValues,
  type Bedroom,
  type BedType,
} from '@agova/validation';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Controller, type Control } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { FormSelect } from '@/components/form-select';
import { FormTextarea } from '@/components/form-textarea';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FieldError, FieldLegend, FieldSet } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  ASK_OPTIONS,
  bedroomLine,
  bedroomsSummary,
  PLACE_TYPE_OPTIONS,
  QUIET_HOURS_OPTIONS,
  SMOKING_OPTIONS,
} from '@/lib/accommodation';
import { FormSection } from './form-section';

// What a listing says about the place (ADR-0022 decision 13; HouseService board): shown to
// guests, never a rule. Part of the accommodation form, on the listing's page.

export type AccommodationControl = Control<
  AccommodationFormValues,
  unknown,
  AccommodationFormOutput
>;
interface FieldsProps {
  control: AccommodationControl;
}

export function PlaceTypeField({ control }: FieldsProps) {
  return (
    <Controller
      control={control}
      name="placeType"
      render={({ field }) => (
        <FieldSet>
          <FieldLegend variant="label">Type of place</FieldLegend>
          <div className="grid gap-2">
            {PLACE_TYPE_OPTIONS.map((option) => (
              <label
                key={option.value}
                className="flex cursor-pointer items-start gap-3 rounded-lg border bg-card p-3 text-sm has-checked:border-primary has-checked:bg-primary/5 has-checked:ring-1 has-checked:ring-primary has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
              >
                <input
                  type="radio"
                  name={field.name}
                  value={option.value}
                  checked={field.value === option.value}
                  onChange={() => field.onChange(option.value)}
                  onBlur={field.onBlur}
                  className="mt-0.5 accent-primary"
                />
                <span className="grid gap-0.5">
                  <span className="font-medium">{option.label}</span>
                  <span className="text-muted-foreground">{option.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </FieldSet>
      )}
    />
  );
}

export function BedroomsSection({ control }: FieldsProps) {
  // The bedroom being edited; one past the last is a new one.
  const [editing, setEditing] = useState<number | null>(null);
  return (
    <FormSection
      layout="page"
      id="stay-bedrooms"
      title="Bedrooms and beds"
      description="Shown to guests. Saved with the rest below."
    >
      <Controller
        control={control}
        name="bedrooms"
        render={({ field, fieldState }) => {
          const bedrooms = field.value;
          return (
            <div className="grid gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground" data-testid="bedrooms-summary">
                  {bedroomsSummary(bedrooms)}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={bedrooms.length >= BEDROOMS_MAX}
                  onClick={() => setEditing(bedrooms.length)}
                >
                  <Plus aria-hidden /> Add a bedroom
                </Button>
              </div>
              {bedrooms.length > 0 && (
                <ul className="divide-y border-t">
                  {bedrooms.map((bedroom, i) => (
                    <li key={i} className="flex items-center justify-between gap-3 py-3">
                      <span className="grid min-w-0 gap-0.5 text-sm">
                        <span className="font-medium">Bedroom {i + 1}</span>
                        <span className="text-xs text-muted-foreground">
                          {bedroomLine(bedroom)}
                        </span>
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={`Edit Bedroom ${i + 1}`}
                        onClick={() => setEditing(i)}
                      >
                        Edit
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <FieldError errors={[fieldState.error]} />
              <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
                <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
                  {editing !== null && (
                    <BedroomEditor
                      number={editing + 1}
                      bedroom={bedrooms[editing] ?? null}
                      onDone={(next) => {
                        field.onChange(
                          next === null
                            ? bedrooms.filter((_, i) => i !== editing)
                            : [...bedrooms.slice(0, editing), next, ...bedrooms.slice(editing + 1)],
                        );
                        setEditing(null);
                      }}
                      onCancel={() => setEditing(null)}
                    />
                  )}
                </DialogContent>
              </Dialog>
            </div>
          );
        }}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          control={control}
          name="bathrooms"
          label="Bathrooms"
          inputMode="numeric"
          maxLength={2}
          hint="Optional."
        />
        <FormField
          control={control}
          name="floorArea"
          label="Floor area (m²)"
          inputMode="numeric"
          maxLength={5}
          hint="Optional."
        />
      </div>
    </FormSection>
  );
}

const NO_BEDS = Object.fromEntries(BED_TYPES.map((type) => [type, ''])) as Record<BedType, string>;

/**
 * One bedroom's beds. Not a form of its own: it sits inside the listing's form, whose Save changes
 * saves it.
 */
function BedroomEditor({
  number,
  bedroom,
  onDone,
  onCancel,
}: {
  number: number;
  /** Null: a new one. */
  bedroom: Bedroom | null;
  /** Null removes the bedroom. */
  onDone: (bedroom: Bedroom | null) => void;
  onCancel: () => void;
}) {
  const [counts, setCounts] = useState<Record<BedType, string>>(() => ({
    ...NO_BEDS,
    ...Object.fromEntries((bedroom?.beds ?? []).map((b) => [b.type, String(b.count)])),
  }));
  const [ownBathroom, setOwnBathroom] = useState(bedroom?.ownBathroom ?? false);
  const [error, setError] = useState<string | null>(null);

  function done() {
    const beds = BED_TYPES.map((type) => ({ type, count: Number(counts[type].trim() || 0) }));
    if (
      beds.some((b) => !Number.isInteger(b.count) || b.count < 0 || b.count > BEDS_OF_A_TYPE_MAX)
    ) {
      setError(`Enter whole numbers up to ${BEDS_OF_A_TYPE_MAX}.`);
      return;
    }
    const some = beds.filter((b) => b.count > 0);
    if (some.length === 0) {
      setError('Add a bed.');
      return;
    }
    onDone({ beds: some, ownBathroom });
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{bedroom ? `Bedroom ${number}` : 'Add a bedroom'}</DialogTitle>
        <DialogDescription>How many of each bed it has.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {BED_TYPES.map((type) => (
            <div key={type} className="grid gap-2">
              <Label htmlFor={`beds-${type}`}>
                {`${BED_LABELS[type].charAt(0).toUpperCase()}${BED_LABELS[type].slice(1)}s`}
              </Label>
              <Input
                id={`beds-${type}`}
                inputMode="numeric"
                maxLength={2}
                placeholder="0"
                value={counts[type]}
                onChange={(e) => {
                  setCounts({ ...counts, [type]: e.target.value });
                  setError(null);
                }}
              />
            </div>
          ))}
        </div>
        <Label className="flex items-center gap-2 font-normal">
          <Checkbox checked={ownBathroom} onCheckedChange={(on) => setOwnBathroom(on === true)} />
          Own bathroom
        </Label>
        {error && (
          <p role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        )}
      </div>
      <DialogFooter>
        {bedroom && (
          <Button
            type="button"
            variant="outline"
            className="sm:mr-auto"
            onClick={() => onDone(null)}
          >
            Remove
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" onClick={done}>
          Done
        </Button>
      </DialogFooter>
    </>
  );
}

export function HouseRulesSection({ control }: FieldsProps) {
  return (
    <FormSection
      layout="page"
      id="stay-rules"
      title="House rules"
      description="Guests see these before they book. A rule you don’t pick is not shown."
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:max-xl:grid-cols-1">
        <FormSelect control={control} name="smoking" label="Smoking" options={SMOKING_OPTIONS} />
        <FormSelect control={control} name="pets" label="Pets" options={ASK_OPTIONS} />
        <FormSelect
          control={control}
          name="parties"
          label="Parties and events"
          options={ASK_OPTIONS}
        />
        <FormSelect
          control={control}
          name="quietHours"
          label="Quiet hours"
          options={QUIET_HOURS_OPTIONS}
        />
      </div>
      <FormTextarea
        control={control}
        name="otherRules"
        label="Other rules (optional)"
        rows={2}
        maxLength={OTHER_RULES_MAX_LENGTH}
      />
    </FormSection>
  );
}

export function AmenitiesSection({ control }: FieldsProps) {
  return (
    <FormSection
      layout="page"
      id="stay-amenities"
      title="Amenities"
      description="Tick what guests can use. Only the ones you tick are shown."
    >
      <Controller
        control={control}
        name="amenities"
        render={({ field }) => (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {AMENITY_GROUPS.map((group) => (
              <FieldSet key={group.label} className="gap-3">
                <FieldLegend variant="label">{group.label}</FieldLegend>
                {group.amenities.map(([id, label]) => (
                  <Label key={id} className="flex items-center gap-2 font-normal">
                    <Checkbox
                      checked={field.value.includes(id)}
                      onCheckedChange={(on) =>
                        field.onChange(
                          on === true
                            ? [...field.value, id]
                            : field.value.filter((other) => other !== id),
                        )
                      }
                    />
                    {label}
                  </Label>
                ))}
              </FieldSet>
            ))}
          </div>
        )}
      />
      <FormField
        control={control}
        name="otherAmenities"
        label="Anything else (optional)"
        hint="Separate with commas."
      />
    </FormSection>
  );
}
