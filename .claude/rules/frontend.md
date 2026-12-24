---
paths:
  - "apps/web/**"
  - "apps/booking-widget/**"
  - "packages/ui/**"
---

# Frontend rules

- Keep components focused and accessible; use semantic HTML and keyboard-friendly interactions.
- Use the project's existing design system and shadcn/ui conventions rather than introducing a second component library.
- Use TanStack Query for server state when appropriate; do not duplicate server state in ad hoc global stores.
- Validate user input for usability, but treat API-side validation and authorization as authoritative.
- Do not embed secrets or privileged provider credentials in browser bundles.
- The booking widget must use the same API and booking domain as hosted booking pages.
- Handle loading, empty, success, validation-error, and network-error states.
- Make booking flows responsive and test important flows at mobile viewport sizes.
- Signed-in pages never stretch on wide screens: every operator page's `<main>` is `PageMain` (`apps/web/src/components/page-main.tsx`), centred at 1200 px, the same on every page with the sidebar open or collapsed.
- Use shadcn/ui primitives (`Select`, `DropdownMenu`, `Dialog`, `Popover`, ...) for controls; never a native `<select>` or a hand-built menu.
- Every service type (tour, transfer, rental, any added later) shows its type with `ServiceTypeBadge`, never a plain badge, and its page has the same header: name, status, type, then the actions that manage the service. Its settings sit in the same two columns, the first (details) wider than the second, from `SERVICE_PAGE_GRID`. Its texts name the type (this tour, this transfer, this rental), never another type's word. Staff add bookings from Bookings and the Overview, not from a service's page.
- A `Calendar` with `selected` is always given `onSelect`: without it, it marks every day clicked by itself.
