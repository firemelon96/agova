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

- [ ] Plan the organizations and memberships slice: schema, operator command, invitations,
      organization switching, cross-tenant denial tests (SAD §13.3).
- [ ] Before the first `/api/v1` write route: the Origin check (ADR-0009, review M4).

## References

- SAD §10.2, §13.1–13.3, §21
- PRODUCT_BRIEF.md (target users)
- ADR-0002, ADR-0009, ADR-0010
