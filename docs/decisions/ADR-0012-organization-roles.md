# ADR-0012: Organization roles and membership rules for the pilot

- Status: Accepted
- Date: 2026-12-06
- Decision owner: Product owner (PD-010)

## Context

Phase 2 still needs organizations, memberships and roles (IMPLEMENTATION_ROADMAP.md). SAD §13.2
proposes OWNER, ADMIN, STAFF and an optional VIEWER, and says role names and permission detail
should come from real pilot workflows. The product brief names two business users: the
owner/administrator and staff. PD-010 had to be settled before the membership schema.

Accounts are invite-only (ADR-0009, ADR-0010). Tenancy is a shared schema with
organization-scoped records (ADR-0002).

## Decision drivers

- Keep the first role model small. SAD §13.2 warns against a complex role matrix at launch.
- One clearly responsible person per business for billing and the payment account (PD-006).
- Keep the pilot invite-only, the same way user accounts work.
- Leave room for assignment-based staff access once the first booking model is chosen (PD-002).

## Options considered

### Option A: Owner, Admin, Staff; one transferable owner (selected)

Benefits: small, matches SAD §13.2 and the product brief, one accountable person, no
"last owner removed" problem.
Trade-offs: a business with two equal partners must pick one owner.

### Option B: Owner, Admin, Staff, Viewer; several owners allowed

Benefits: more flexible.
Trade-offs: more states to test, and every owner change must keep at least one owner. No pilot
workflow asks for it yet.

## Decision

The product owner chose the recommended answers for all six PD-010 questions (2026-12-06):

1. **Roles at launch:** `OWNER`, `ADMIN`, `STAFF`. A read-only `VIEWER` may come later.
2. **Owners:** exactly one owner per organization. Ownership can be transferred to another
   member.
3. **Owner-only actions:** billing and the payment account, deleting the organization,
   transferring ownership, and adding or removing admins. Admins can do everything else,
   including inviting and removing staff.
4. **Staff:** see and manage all of the organization's bookings and customers. No access to
   settings, services or members. Assignment-based access ("only my bookings") waits for PD-002.
5. **Several organizations per person:** allowed. The dashboard gets an organization switcher.
6. **Creating organizations in the pilot:** only the operator, from the command line, who then
   invites the owner by email. No self-service organization sign-up.

The API enforces every rule on the server (SAD §10.2). The UI only hides what a role cannot do.

### Implementation (owner decision, 2026-12-06)

Organizations and memberships are AGOVA's own Prisma models and `/api/v1` routes, not Better
Auth's organization plugin. The plugin's defaults (several owners, users creating their own
organizations) contradict the decisions above, its routes would sit under `/api/auth` outside
the Zod contract and the `/api/v1` Origin check, and it has its own invitation system next to
ADR-0010's. Better Auth stays responsible for identity only.

- The current organization is in the address (`/o/<organization id>`), not in the session. The
  API checks membership on every request.
- A request for an organization the user does not belong to gets 404, the same as an unknown
  one.
- The database allows at most one `OWNER` per organization (partial unique index
  `membership_one_owner`, Prisma's `partialIndexes` preview feature).
- Role permissions live in one file, `apps/api/src/organizations/permissions.ts`.
- Every route under `/api/v1/organizations/:organizationId` passes the membership check, mounted
  once on the router. Handlers scope queries by the loaded membership's organization id, never by
  `req.params` or the request body, and look up child records by id and organization id.

### Payments (owner decision, 2026-12-06)

Staff record payments (`bookings:manage`). Voiding a recorded payment and recording a refund
need `payments:adjust`, given to owners and admins: whoever takes the money cannot also erase it
(ADR-0004, booking slice 1, part 6).

### Exports (owner decision, 2026-12-20)

Downloading bookings as CSV needs `bookings:export`, given to owners and admins. A file holds
every guest's name, phone and email in it and leaves Kumpas, so it is for whoever manages the
business; staff keep seeing bookings on screen (`bookings:manage`). Two files:

- `GET .../bookings/export`: the bookings list with its filters (dates up to 92 days, trip,
  status, search), with money (total, deposit, paid, refunded, balance). More than 1,000
  matching bookings is refused, never cut short.
- `GET .../departures/:departureId/guests`: one departure's guest list, without cancelled or
  expired bookings, with what is left to collect.

Both answer `no-store`, quote fields per RFC 4180, and turn text a spreadsheet would run as a
formula into text. Each download is logged with the user and the number of bookings, never
guest details.

### Managing members (owner decisions, 2026-12-06)

1. **Existing accounts are added at once.** When an owner or admin adds someone who already has
   an AGOVA account, the membership starts immediately and the person gets an email naming the
   organization, who added them, and their role. There is no pending state.
2. **At most 20 additions per person per hour**, across organizations. Further additions get
   `429 RATE_LIMITED`. After the security review, the limit counts rows in
   `member_email_event`, which outlive memberships, so removing and re-adding people does not
   reset it. Invitation resends count too, one address gets at most 3 member emails per hour
   from anyone, and a per-person advisory lock makes the count and the insert atomic.
3. **Owners and admins may invite people who have no account**, with ADR-0010's invitation
   email, which then names the organization and the inviter. This extends ADR-0010, where only
   the operator created accounts. Public sign-up stays disabled.

Rules: owners add, remove and re-role admins and staff; admins add and remove staff only; only
the owner changes roles; members other than the owner may leave; nobody removes or demotes the
owner. A failed email does not undo an addition; the API says so and an invitation can be resent.
Names that go into emails (people, organizations, inviters) must be on one line: the API refuses
control characters in names it accepts, and the email templates flatten any that come from
elsewhere, such as a name a user changed on their own profile. Role changes and removals only
apply if the member still has the role that was checked.
Admins can tell whether an email already has an account (the member shows as active or invited);
accepted as a small leak for trusted business admins.

### Transferring ownership (owner decisions, 2026-12-06)

1. **Who can become owner:** any active member of the organization, admin or staff. Someone who
   has not accepted their invitation cannot, because they have not proven the address is theirs.
2. **The former owner becomes an admin.** They may then leave like any other admin.
3. **Recent sign-in:** the owner must have signed in within the last 15 minutes (the session's
   creation time). Otherwise the API answers `403 REAUTH_REQUIRED` and the owner signs out and in
   again. A stolen session older than that cannot move ownership.
4. **No acceptance step:** the transfer takes effect at once, like adding a member. The page asks
   the owner to type the organization's name to confirm.
5. **Emails to both:** the new owner is told, and the former owner gets a security notice saying
   what to do if it was not them. These emails are not rate limited: there is one owner at a time.

`POST /api/v1/organizations/:id/ownership` with `{ membershipId }` demotes the owner and then
promotes the member in one transaction. Each update applies only if the row still has the role
that was checked; a concurrent change gets 409, and the one-owner index is the backstop. A failed
email, or any other error after the transfer is saved, does not undo it or fail the request.
The recent sign-in check relies on Better Auth setting `session.createdAt` only at sign-in;
turning on its session cookie cache, session `additionalFields`, or a plugin that creates
sessions needs this re-checked. An operator command for an owner who has lost their account is
not built; it can be added if a pilot needs it.

### Public page settings (owner decisions, 2026-12-08)

Each business configures its public page itself: contact phone and email, slogan and
description, address and a Google Maps link, Facebook, Instagram, website, WhatsApp and Viber,
and booking policies (cancellation, what to bring). Owner and admins edit them
(`settings:manage`); staff can view. The owner may rename the business; the public address
(slug) stays the same, so shared links keep working, and only the operator changes it. Logo and
images are a later task.

Built (part 1, data and API): table `organization_profile` (migration
`20261208140000_organization_profile`; every field optional, empty stored as null, lengths and
https-only links checked by the database too). `GET` and `PUT
/api/v1/organizations/:id/profile`; the PUT replaces every field, so a field left out is cleared,
and the last save wins. A rename by anyone but the owner is refused with 403 and saves nothing;
the role is read again under a row lock inside the transaction. The log names the changed fields
only, plus the old and new name on a rename. The public catalog carries the profile. Links must be
plain https on the expected site (Facebook, Instagram and Google Maps hosts by exact name; a
website on a named host, no IP addresses), with no spaces, backslashes, user name, password or
port, and are stored in their parsed form, so what was checked is what guests get. Long text
refuses every invisible formatting character except zero-width joiners (this also applies to
booking and payment notes). Security review (2026-12-08): nothing Critical or High; its link,
text, rename-race and Maps findings are fixed.

Names that look like AGOVA are refused (owner decision, 2026-12-08): a rename to a name with a
word containing "agova", or words spelling exactly it when run together ("AGOVA Support",
"A.G.O.V.A", "AG0VA", "AGØVA", small capitals and Cyrillic, Greek or Cherokee look-alikes; a
letter from another script counts as a possible match when at least three real ones line up) gets
400 and saves nothing. Only a new name is checked, so a name the operator chose stays savable;
words that only share letters across a space ("Santiago Van Rentals") are fine. No list catches
every disguise; renames are logged with both names for the operator. Other fields (slogan,
description) are not checked.

Part 2 (dashboard, 2026-12-08): a "Public page" tab at `/o/<id>/public-page` for every member;
the owner and admins edit the whole form, the name only by the owner (read-only with the reason
for admins), staff see it read-only. Links show in their stored form after saving. Checked in
headless Chrome as owner (desktop), admin and staff (mobile). Security review: nothing High; its
look-alike findings (missed disguises, refused names across words) are fixed.

Part 3 (public pages, 2026-12-08): the public page shows the slogan under the name, the
description, a "Before you go" box (cancellation policy, what to bring; also above the booking
form and on the guest's booking page) and a contact box (phone and email as `tel:` and
`mailto:` links, WhatsApp as a wa.me link only for a number with its country code, Viber as
text, address and Maps link, website, Facebook and Instagram). Each link names its site, opens
in a new tab with `rel="noopener noreferrer nofollow ugc"`, and only plain https links are ever
shown as links; the box says the details are provided by the business. The guest confirmation
email gives the contact phone and email as "the contact details they gave", never links. The
contact email is not verified. Checked in headless Chrome, mobile and desktop, with the real
guest email from the outbox. Security review (2026-12-08): nothing High; a website or contact email
whose host looks like AGOVA is now refused (the name rule applied to them), Facebook redirect
pages (`/l.php`, `/flx`) and dead goo.gl links are refused, and the page links an email only when
it is a plain address.

### Choosing an organization after sign-in (owner decisions, 2026-12-08)

Signing in (password or Google) leads to `/start`: someone with one organization goes straight
into it; someone with two or more chooses, with the one last opened marked; someone with none is
told that AGOVA sets up each business for its owner, who then invites the team. "Create an
organization" is shown there, and "Add organization" in the sidebar's switcher, both disabled:
creating organizations stays the operator's (decision 6 above) until self-service sign-up is
decided. Leaving an organization also leads to `/start`.

The signed-in app remembers the organization last opened in a cookie (`agova_last_org`, its id
only, a year, `SameSite=Lax`), written by the organization pages once they have opened (not by
the proxy: Next.js hides link prefetches from it, and a menu of organizations prefetches each).
It is a preference, never access: an organization the user no longer belongs to is ignored, and
every page and the API check membership. The account page's sidebar shows that organization and
its sections.

## Consequences

### Positive

- The membership schema can be designed now.
- Permission checks stay simple: one role per membership.

### Negative / trade-offs

- Staff see all bookings of their organization until assignment-based access exists.
- Two equal partners cannot both be owner.

### Risks

- Pilot workflows may need a different split between admin and staff. Changing it needs a new
  decision, and the permission checks should live in one place so the change stays small.

## Follow-up actions

- [x] Step 1 (2026-12-06): schema and migration, `org:create` operator command, read-only
      organization API, `/account` list, `/o/<id>` page with an organization switcher,
      cross-tenant denial tests (SAD §13.3).
- [x] Before the first `/api/v1` write route: the Origin check (ADR-0009, review M4).
- [x] Step 2a (2026-12-06): member API (list, add, change role, remove or leave, resend
      invitation), member emails, `addedById` and the rate limit.
- [x] Step 2b (2026-12-06): the members page on `/o/<id>/members` (list, add, change role,
      remove, resend invitation) and "Leave organization" on the overview.
- [x] Step 3a (2026-12-06): ownership transfer API (owner only, recent sign-in, one
      transaction, demote before promote), emails to both owners, `canTransferOwnership` on
      members.
- [x] Step 3b (2026-12-06): "Make owner" on the members page for the owner, a dialog that asks
      for the organization's name, and "Sign out and sign in again" when the sign-in is too old.
      The sign-in page then says why; it does not return the owner to the page (no redirect
      parameter, so no open redirect).
- [x] Cap the length of user names (2026-12-06, owner decisions): 1–100 characters on one line
      (`PERSON_NAME_MAX_LENGTH`), checked by the shared schema, Better Auth's user create and
      update hooks, and a database check (`user_name_check`). Better Auth's `/update-user` is
      closed until a profile page exists; reopen it with that page. Member emails still shorten
      names, now to the same limit.
- [ ] When account deletion is built: a member's account cannot be deleted while memberships
      exist (`ON DELETE RESTRICT`); handle it explicitly instead of failing with a 500.
- [x] Removing or demoting an admin (owner decision and done, 2026-12-08; from the ADR-0005
      part 3 security review): the owner must have signed in within the last 15 minutes (403
      `REAUTH_REQUIRED` before anything changes; the members page offers sign out and sign in
      again), and the admin is emailed who did it and when, with what to do if unexpected.
      Verified addresses only; saved with the change and retried for 24 hours by the email outbox (ADR-0005, 2026-12-08), never undoing the change. An admin
      leaving on their own needs neither. Staff changes are unchanged. Checked in headless
      Chrome, desktop and mobile. Security review (2026-12-08): nothing High or Medium; the link
      is now built with `new URL` and the notifier cannot reject. Known, from before: the actor's
      role is read once per request, so a removal already in flight while the owner transfers
      ownership still completes (it still needs the recent sign-in and still sends the email).

## References

- SAD §10.2, §13.1–13.3, §21
- PRODUCT_BRIEF.md (target users)
- ADR-0002, ADR-0009, ADR-0010
