import { describe, expect, it } from 'vitest';
import { OrgSetPlanArgsError, parseOrgSetPlanArgs } from '../../src/cli/org-set-plan-args';

const ID = '01900000-0000-7000-8000-000000000001';

describe('parseOrgSetPlanArgs', () => {
  it.each([
    ['website', 'WEBSITE'],
    [' Booking-Page ', 'BOOKING_PAGE'],
  ])('sets the plan from %j', (plan, expected) => {
    expect(parseOrgSetPlanArgs(['--organization', ID, '--plan', plan])).toEqual({
      organizationId: ID,
      plan: expected,
    });
  });

  it.each([
    [[], '--organization: Required.'],
    [['--organization', 'nope', '--plan', 'website'], '--organization: Use an organization id.'],
    [['--organization', ID], '--plan: Required.'],
    [['--organization', ID, '--plan', 'WEBSITE_PLUS'], '--plan: Use booking-page or website.'],
    [['--organization', ID, '--plan', 'website', 'extra'], 'positional'],
  ])('rejects %j', (argv, message) => {
    expect(() => parseOrgSetPlanArgs(argv)).toThrow(OrgSetPlanArgsError);
    expect(() => parseOrgSetPlanArgs(argv)).toThrow(message);
  });
});
