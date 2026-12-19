import { describe, expect, it } from 'vitest';
import {
  OrgSetServiceLimitArgsError,
  parseOrgSetServiceLimitArgs,
} from '../../src/cli/org-set-service-limit-args';

const ID = '01900000-0000-7000-8000-000000000001';

describe('parseOrgSetServiceLimitArgs', () => {
  it.each([
    ['5', 5],
    [' 0 ', 0],
    ['200', 200],
  ])('sets the limit from %j', (limit, expected) => {
    expect(parseOrgSetServiceLimitArgs(['--organization', ID, '--limit', limit])).toEqual({
      organizationId: ID,
      limit: expected,
    });
  });

  it.each([
    [[], '--organization: Required.'],
    [['--organization', 'nope', '--limit', '5'], '--organization: Use an organization id.'],
    [['--organization', ID], '--limit: Required.'],
    [['--organization', ID, '--limit', '201'], '--limit: Use a whole number from 0 to 200.'],
    [['--organization', ID, '--limit=-1'], '--limit: Use a whole number from 0 to 200.'],
    [['--organization', ID, '--limit', '2.5'], '--limit: Use a whole number from 0 to 200.'],
    [['--organization', ID, '--limit', 'ten'], '--limit: Use a whole number from 0 to 200.'],
    [['--organization', ID, '--limit', '5', 'extra'], 'positional'],
  ])('rejects %j', (argv, message) => {
    expect(() => parseOrgSetServiceLimitArgs(argv)).toThrow(OrgSetServiceLimitArgsError);
    expect(() => parseOrgSetServiceLimitArgs(argv)).toThrow(message);
  });
});
