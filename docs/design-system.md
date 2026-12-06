# AGOVA design system

How AGOVA looks, and how to build screens that stay consistent. The tokens live in
[`apps/web/src/app/globals.css`](../apps/web/src/app/globals.css); the components live in
[`apps/web/src/components`](../apps/web/src/components). Run `pnpm dev` and open
`/design-system` to see everything below. That page is development-only: production returns
404.

## Brand

- **Name:** AGOVA. **Tagline:** Business in Motion.
- **Personality:** bold, futuristic, premium, reliable, modern, innovative. AGOVA should read
  as a technology company, not a booking website.
- **Logo:** for now a text wordmark ([`wordmark.tsx`](../apps/web/src/components/wordmark.tsx)):
  "AGOVA" in Space Grotesk Bold with a small cyan dot. Replace it when a designed logo exists.
- **Positioning copy** describes booking and business management for service businesses.
  The first pilot segment and booking model are still open product decisions
  ([OPEN_DECISIONS.md](architecture/OPEN_DECISIONS.md)), so brand copy must not present one
  segment as AGOVA's focus.

## Colour

### Brand palette

| Name        | Hex       | Use                                                   |
| ----------- | --------- | ----------------------------------------------------- |
| Primary     | `#2563EB` | Primary actions, links, focus rings                   |
| Secondary   | `#38BDF8` | Highlights only (the `highlight` token): use sparingly |
| Dark        | `#101B2D` | Brand surfaces, future sidebar; dark-theme cards      |
| Darker      | `#0F172A` | Text; dark surfaces                                   |
| Background  | `#F8FAFC` | Application background                                |
| Border      | `#E2E8F0` | Borders and dividers                                  |
| Success     | `#16A34A` | Paid, confirmed                                       |
| Warning     | `#F59E0B` | Pending, needs attention                              |
| Destructive | `#DC2626` | Errors, cancellations                                 |
| Info        | `#0EA5E9` | Information                                           |

### Semantic tokens

Components use semantic Tailwind classes (`bg-primary`, `text-muted-foreground`,
`border-border`), never hex values or Tailwind palette colours (`bg-blue-600`). Changing the
brand then means editing `globals.css` only. Values are OKLCH, with the hex beside each.

| Token                                    | Light                  | Dark                   | Use                                  |
| ---------------------------------------- | ---------------------- | ---------------------- | ------------------------------------ |
| `background` / `foreground`              | `#F8FAFC` / `#0F172A`  | `#0B1220` / `#F8FAFC`  | Page                                 |
| `card`, `popover` / `*-foreground`       | `#FFFFFF` / `#0F172A`  | `#101B2D` / `#F8FAFC`  | Cards, dialogs, menus                |
| `primary` / `primary-foreground`         | `#2563EB` / `#FFFFFF`  | `#3B82F6` / `#0F172A`  | Main action                          |
| `secondary` / `secondary-foreground`     | `#F1F5F9` / `#0F172A`  | `#1E293B` / `#F8FAFC`  | Secondary button: neutral surface    |
| `muted` / `muted-foreground`             | `#F1F5F9` / `#475569`  | `#1E293B` / `#94A3B8`  | Quiet surfaces, supporting text      |
| `accent` / `accent-foreground`           | `#EFF6FF` / `#0F172A`  | `#1E293B` / `#F8FAFC`  | Hover in menus and ghost buttons     |
| `destructive` / `destructive-foreground` | `#DC2626` / `#FFFFFF`  | same                   | Destructive buttons                  |
| `border`                                 | `#E2E8F0`              | `#263449`              | Cards, dividers                      |
| `input`                                  | `#8091A8`              | `#5B697C`              | Form field borders                   |
| `ring`                                   | `#2563EB`              | `#3B82F6`              | Focus ring                           |
| `brand` / `brand-foreground`             | `#101B2D` / `#F8FAFC`  | same                   | Brand panels                         |
| `highlight` / `highlight-foreground`     | `#38BDF8` / `#0F172A`  | same                   | Accents (wordmark dot)               |

Status colours come in three tokens each, for success, warning, info and destructive:

| Token          | Light (success example) | Use                                   |
| -------------- | ----------------------- | ------------------------------------- |
| `success`      | `#16A34A`               | Icons, borders, dots: never text      |
| `success-subtle` | `#F0FDF4`             | Background of a status badge or alert |
| `success-text` | `#166534`               | Text on the subtle background         |

### Colour rules

- Blue is the interactive colour. Do not use it for decoration or large backgrounds.
- Cyan is an accent. Never put white text on it (2.1:1).
- White text fails WCAG AA on the success, warning, info and cyan brand colours. Show status
  with the subtle background and `-text` colour instead (badge variants `success`,
  `warning`, `info`, `danger`; alert variants `success`, `warning`, `info`, `destructive`).
- Input borders are darker than `border` so fields stay visible (3:1, WCAG 1.4.11).
- In dark mode the primary button uses navy text: white on `#3B82F6` is only 3.7:1.
- Prefer borders to shadows; no glows and no gradients on interface surfaces.
- [`design-tokens.test.ts`](../apps/web/test/design-tokens.test.ts) checks every text and
  surface pair above against AA in both themes. Run `pnpm --filter @agova/web test` after any
  colour change.

## Typography

Fonts load through `next/font/google` in the root layout. Next.js downloads them at build
time and serves them from the app, so browsers never contact Google. Builds need network
access.

- **Inter** (`font-sans`, the default) for interface text: forms, tables, navigation,
  buttons, body.
- **Space Grotesk** (`font-display`) for marketing headlines and brand moments only. Do not
  use it inside dashboard screens.

| Element                   | Classes                                                       | Size     |
| ------------------------- | ------------------------------------------------------------- | -------- |
| Marketing hero            | `font-display font-bold text-4xl sm:text-5xl lg:text-hero`    | 56px     |
| Marketing section heading | `font-display font-semibold text-3xl sm:text-4xl`             | 36px     |
| Dashboard / page heading  | `text-2xl font-semibold tracking-tight`                       | 24px     |
| Card heading              | `CardTitle` (`font-semibold`, 16px)                           | 16px     |
| Body                      | `text-base` or `text-sm`                                      | 16 / 14px |
| Caption, table header     | `text-xs font-medium`                                         | 12px     |

Form labels stay at 14px (the shadcn `Label` default) for readability; 12px is for captions
and metadata.

## Spacing and layout

Tailwind's 4px scale. Conventions in use:

| Where                       | Classes                                   |
| --------------------------- | ----------------------------------------- |
| Page container              | `mx-auto w-full max-w-6xl px-4 sm:px-6`   |
| Page vertical padding       | `py-10`                                   |
| Between page sections       | `gap-12` (preview) or `gap-6` (app pages) |
| Card padding                | built in (`px-6`, `py-6`, `gap-6`)        |
| Between form fields         | `gap-4`                                   |
| Label to input              | `gap-2`                                   |
| Signed-out pages            | the `(auth)` layout: centred, `max-w-sm`  |

Grid containers that hold wide content (tables) need `grid-cols-1` so the content scrolls
inside its box instead of widening the page.

## Radius

| Token        | Value | Used by                     |
| ------------ | ----- | --------------------------- |
| `rounded-sm` | 6px   | Small elements              |
| `rounded-md` | 8px   | Buttons, inputs, menu items |
| `rounded-lg` | 12px  | Cards, dialogs, alerts      |
| `rounded-xl` | 16px  | Large panels                |

## Components

shadcn/ui components are copied into `apps/web/src/components/ui` and are ours to edit. Add
more with `pnpm dlx shadcn@<version> add <name>` from `apps/web`, then check the result:
imports must use `@/lib/utils` (the CLI once pointed them at an unrelated npm package),
lint must pass, and new text colours must meet AA in both themes.

| Component     | Conventions                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------- |
| Button        | `default` (primary), `secondary` (neutral), `outline`, `ghost`, `destructive`, `link`. One primary per view.   |
| Card          | White (light) or `#101B2D` (dark), 1px border, 12px radius, `shadow-xs`.                                      |
| Input         | Use [`FormField`](../apps/web/src/components/form-field.tsx): label, input and linked hint. Mark errors with `aria-invalid`. |
| Badge         | Status uses `success`, `warning`, `info`, `danger`; `default` only for neutral emphasis.                      |
| Alert         | Use [`Notice`](../apps/web/src/components/notice.tsx) for form results: errors `role="alert"`, others `role="status"`. |
| Table         | Wrap in a card with `py-0` and an `overflow-x-auto` box; status in badges; row hover is built in.             |
| Dialog, menus | Surfaces use `popover`; the destructive menu item uses `destructive-text`.                                    |
| Icons         | Lucide only, 16px (`size-4`), `aria-hidden` when next to text; icon-only buttons need `aria-label`.           |

App-level pieces: [`AuthCard`](../apps/web/src/components/auth-card.tsx),
[`SubmitButton`](../apps/web/src/components/submit-button.tsx),
[`TextLink`](../apps/web/src/components/text-link.tsx), the site header and footer.

## Themes

- Light is the default. Dark tokens are defined under `.dark` and apply only inside an
  element with that class: the operating-system setting is ignored for now.
- `.light` restores light tokens inside a dark area.
- No theme switcher yet (owner decision, 2026-12-06). When user settings exist, add one,
  most likely `next-themes`, and check every screen in dark mode first.
- Dialogs and menus render at the end of `<body>`, so a dark theme must be set on `<html>`,
  not on a wrapper, for them to follow it.

## Accessibility

- Text meets WCAG AA (4.5:1); focus rings and input borders meet 3:1. The token test enforces
  both.
- Every input has a visible label. Hints are linked with `aria-describedby`.
- Focus is always visible (`focus-visible` ring); never remove outlines without a replacement.
- Keep the visual order and the tab order the same.
- Check new screens at 390px wide and with the keyboard alone.
