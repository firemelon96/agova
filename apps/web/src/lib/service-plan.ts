import {
  EMPTY_SERVICE_FORM,
  serviceToFormValues,
  type Service,
  type ServiceFormOutput,
  type ServiceFormValues,
} from '@agova/validation';

// The service form on each plan (ADR-0017, amended 2026-12-15): off "Website" a trip holds only
// what booking needs, so its description and a package's itinerary and inclusions are neither
// shown nor sent, and what is saved stays. `full` is true on the Website plan.

/**
 * The form's values for the plan: off "Website" the hidden fields start empty, so the form's own
 * checks never stop on something the owner cannot see.
 */
export function serviceFormValuesFor(
  service: Service | undefined,
  full: boolean,
): ServiceFormValues {
  const values = service ? serviceToFormValues(service) : EMPTY_SERVICE_FORM;
  return full ? values : { ...values, description: '', itinerary: [], inclusions: [] };
}

/**
 * What is sent for the plan. Off "Website" the description is never sent, nor a package's
 * itinerary and inclusions, so the saved ones stay; a day tour sends them empty, as it must.
 */
export function serviceRequestFor(
  values: ServiceFormOutput,
  full: boolean,
): Partial<ServiceFormOutput> {
  if (full) return values;
  const { description: _description, itinerary, inclusions, ...rest } = values;
  return rest.tourType === 'DAY' ? { ...rest, itinerary, inclusions } : rest;
}
