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
- [ ] Step 3: transferring ownership (owner only, recent sign-in, one transaction). The
      one-owner index cannot be deferred, so demote the old owner before promoting the new one;
      the service refuses removing or demoting the owner any other way.
- [ ] When account deletion is built: a member's account cannot be deleted while memberships
      exist (`ON DELETE RESTRICT`); handle it explicitly instead of failing with a 500.

## References

- SAD §10.2, §13.1–13.3, §21
- PRODUCT_BRIEF.md (target users)
- ADR-0002, ADR-0009, ADR-0010
