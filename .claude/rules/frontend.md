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
