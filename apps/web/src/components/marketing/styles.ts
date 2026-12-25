import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** The marketing pages' button: larger than the app's, and it lifts a pixel under the pointer. */
export const marketingButton = cn(
  buttonVariants(),
  'h-12 rounded-[10px] px-5.5 text-base font-semibold hover:-translate-y-px motion-reduce:hover:translate-y-0',
);

/** The width the site's header, footer and marketing sections share: 1200px and the sides. */
export const SITE_WIDTH = 'mx-auto w-full max-w-[1280px] px-5 md:px-10';

/** A section heading on the home page. */
export const sectionHeading =
  'font-display text-3xl leading-[1.15] font-bold tracking-[-0.03em] text-balance md:text-[42px]';

/** Marks the hero's form: on phones, the bar at the foot of the screen waits until it is gone. */
export const HERO_FORM_MARKER = 'data-hero-form';
