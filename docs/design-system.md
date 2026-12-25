# Kumpas design system

How Kumpas looks, and how to build screens that stay consistent. The tokens live in
[`apps/web/src/app/globals.css`](../apps/web/src/app/globals.css); the components live in
[`apps/web/src/components`](../apps/web/src/components). Run `pnpm dev` and open
`/design-system` to see everything below. That page is development-only: production returns
404.

## Brand

- **Name:** Kumpas (renamed from AGOVA, 2026-12-09; ADR-0013). **Tagline:** Business in Motion.
- **Personality:** bold, futuristic, premium, reliable, modern, innovative. Kumpas should read
  as a technology company, not a booking website.
- **Logo:** the Kumpas logo kit (2026-12-18), as [`KumpasLogo`](../apps/web/src/components/kumpas-logo.tsx):
  a navy K stem with a cyan and a blue blade, beside "Kumpas" in Space Grotesk Bold as outlines.
  `variant="mark"` is the K alone. The stem and the word take the text colour (`text-brand` on
  light, `text-white` with `tone="dark"` on navy); the blades stay brand colours. Size it by
  height (`h-7 w-auto`). The browser and home-screen icons are `app/icon.svg` and
  `app/apple-icon.png`. Emails keep a text wordmark: they carry no images.
- **Positioning copy** describes booking and business management for service businesses.
  The pilot segment is decided (PD-001: Palawan tour and activity operators), so marketing
  pages may name them, but the brand itself stays general
  ([OPEN_DECISIONS.md](architecture/OPEN_DECISIONS.md)). The home page is written for them, so
  that they find it by searching: "Online booking system for tour operators in Palawan" (owner
  decision, 2026-12-25).
- **Marketing pages** (`/`, `/pricing`, `/request-access`, `/privacy`, `/terms`) claim only what
  Kumpas does today: no testimonials, customer logos, statistics or stock photos. The people and
  the trip photo in the home page's pictures are examples, drawn as Kumpas's own screens.
- **The home page** follows the board "Marketing page, improved for search and requests". Its
  blue bands carry `.light`, because white words are readable on the light theme's blue only.
  Every word is in the HTML, closed answers and both videos' steps included; videos load on Play;
  nothing fades in on scroll. `lib/site.ts` holds the canonical address, link previews and
  structured data.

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
| `highlight` / `highlight-foreground`     | `#38BDF8` / `#0F172A`  | same                   | Accents (the logo's upper blade)     |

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
| Dashboard / page heading  | `text-2xl font-semibold tracking-tight`, via [`PageHeader`](../apps/web/src/components/page-header.tsx): the section's name and a one-line subtitle, never the organization's name (it is in the sidebar and breadcrumb) | 24px     |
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

Signed-in pages never stretch to the screen (owner rule, 2026-12-18): every page of the operator
app uses [`PageMain`](../apps/web/src/components/page-main.tsx), centred and 1200 px at most (the
Overview's width, Current app board "Main"), whether the sidebar is open or collapsed. A page
narrows its own content inside it where its board does; it does not change the main's width.

Controls are shadcn/ui primitives, never native elements styled by hand (owner rule,
2026-12-18): `Select` for a choice from a list, `DropdownMenu` for a menu of actions, `Dialog`,
`Popover`, `Tabs` and the rest from `src/components/ui`. Add a missing one with the shadcn CLI.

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
lint must pass, and new text colours must meet AA in both themes. The registry now lists a `cn`
npm package as a dependency and the CLI adds it to `package.json`: revert that, our `cn` is
local. The CLI also stops at its "overwrite?" prompt for files we already have; to take only
new files, print them with `pnpm dlx shadcn@<version> view <name>` and copy them in.

| Component     | Conventions                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------- |
| Button        | `default` (primary), `secondary` (neutral), `outline`, `ghost`, `destructive`, `link`. One primary per view.   |
| Card          | White (light) or `#101B2D` (dark), 1px border, 12px radius, `shadow-xs`.                                      |
| Input         | Use [`FormField`](../apps/web/src/components/form-field.tsx) inside a form (see Forms below): label, input, hint and error. |
| Badge         | Status uses `success`, `warning`, `info`, `danger`; `default` only for neutral emphasis.                      |
| Alert         | Use [`Notice`](../apps/web/src/components/notice.tsx) for form results: errors `role="alert"`, others `role="status"`. |
| Table         | Wrap in a card with `py-0` and an `overflow-x-auto` box; status in badges; row hover is built in.             |
| Dialog, menus | Surfaces use `popover`; the destructive menu item uses `destructive-text`.                                    |
| Steps         | A flow in steps ([`new-booking-steps.tsx`](../apps/web/src/app/o/[organizationId]/bookings/new-booking-steps.tsx)): "Step N of M." under the title, a segmented `role="progressbar"`, the step's heading takes the focus; Cancel, Back, then one primary (Continue, then Confirm). |
| Icons         | Lucide only, 16px (`size-4`), `aria-hidden` when next to text; icon-only buttons need `aria-label`.           |

### App shell (2026-12-08)

The signed-in app (`/account` and `/o/<id>/...`) uses shadcn's sidebar in the sidebar-07 layout:
[`AppShell`](../apps/web/src/components/app-shell/app-shell.tsx), set by the `account` and
`o/[organizationId]` layouts. The sidebar has the organization switcher (always a menu: the user's organizations, then
"Add organization", disabled while only Kumpas creates them), the organization's sections (shown by role, from
[`organization-sections.ts`](../apps/web/src/lib/organization-sections.ts); the API still
refuses what a role cannot do), and the user menu (Account, System status, Sign out). On `/account` it shows the
organization last opened (ADR-0012). After sign-in, `/start` opens the user's organization or
lets them choose one. It
collapses to icons on desktop (remembered in shadcn's `sidebar_state` cookie) and opens as a
sheet on phones, closing when a link is followed. A slim top bar has the menu button and a
breadcrumb (organization / section). Pages keep their own `<main>` and their page title. Public
booking pages, sign-in pages and the home page keep the site header and footer (`SiteChrome`).
Sidebar colours are the card surface and the brand accents (`--sidebar-*` in `globals.css`).

App-level pieces: [`AuthCard`](../apps/web/src/components/auth-card.tsx),
[`SubmitButton`](../apps/web/src/components/submit-button.tsx),
[`TextLink`](../apps/web/src/components/text-link.tsx), the site header and footer.

## Forms

Forms use [React Hook Form](https://react-hook-form.com/) with Zod, the pattern shadcn/ui
recommends. The pieces:

- **Schema:** each form's rules are a Zod schema in `packages/validation` (for example
  [`auth-forms.ts`](../packages/validation/src/auth-forms.ts)), so the same rules and limits
  can be shared with the API. Password limits come from `PASSWORD_MIN_LENGTH` and
  `PASSWORD_MAX_LENGTH`, which the auth configuration uses too.
- **Form:** `useForm({ resolver: zodResolver(schema), defaultValues })`. Give every field a
  default (`''` for text) so inputs stay controlled.
- **Fields:** [`FormField`](../apps/web/src/components/form-field.tsx) with `control` and a
  `name` from the schema. It is built on shadcn's [`Field`](../apps/web/src/components/ui/field.tsx).
- **The `<form>` element:** `method="post"`, `noValidate`, and
  `onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}`.
  - `method="post"`: a submit before the page is interactive would otherwise be a GET with
    the values, passwords included, in the URL.
  - `noValidate`: messages come from the schema, not the browser. Keep `required`,
    `autoComplete` and `type` on inputs for assistive technology and password managers.
- **Busy state:** use `form.formState.isSubmitting` for the submit button and `aria-busy`.
- **Server errors** (wrong password, expired link, rate limits) go in a
  [`Notice`](../apps/web/src/components/notice.tsx) above the submit button, not on a field.
  The API stays the authority: the schema only gives quicker feedback.

Behaviour users get:

- Errors appear after the first submit, then update as the user types.
- On a failed submit, focus moves to the first invalid field.
- Each error is announced (`role="alert"`), the input gets `aria-invalid`, and
  `aria-describedby` links the input to its hint and its error.
- A mismatch between two fields (such as a password confirmation) shows on the second field.

Sign-in checks only that a password is present, so the page never reveals the length rule.

## Themes

- Light and dark (owner decision, 2026-12-20). Each person picks **Light**, **Dark** or
  **System** in the account menu (signed in) or the footer's theme menu (marketing and sign-in
  pages). System, the default, follows the device. The choice is kept in this browser only, in
  the `kumpas-theme` cookie; no account setting and no extra dependency (`src/lib/theme.ts`).
- The theme is the `dark` class on `<html>`, so dialogs and menus, which render at the end of
  `<body>`, follow it. A small script in `<head>`, with the page's CSP nonce, sets it before the
  first paint, so a dark page never flashes light; `ThemeProvider` keeps it right when the page,
  the choice or the device's setting changes. `color-scheme` follows, for the browser's own
  controls and scrollbars.
- A business's own pages always stay light, whatever the person chose: its booking page and
  website (`/b/...`), the booking widget (`/embed/...`) and the owner's website preview. Guests
  see the business's design. So does the design-system page, which shows both themes.
- `.light` restores light tokens inside a dark area.
- Every screen is checked in both themes. A component that sets its own colours over a variant
  (such as a white button on the navy brand panel) must repeat them with `dark:`, as the
  variant's `dark:` styles would win.

## Accessibility

- Text meets WCAG AA (4.5:1); focus rings and input borders meet 3:1. The token test enforces
  both.
- Every input has a visible label. Hints and errors are linked with `aria-describedby`; errors
  are announced and set `aria-invalid` (see Forms).
- Focus is always visible (`focus-visible` ring); never remove outlines without a replacement.
- Keep the visual order and the tab order the same.
- Check new screens at 390px wide and with the keyboard alone.
