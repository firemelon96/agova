import { describe, expect, it } from 'vitest';
import { OrgSetSlugArgsError, parseOrgSetSlugArgs } from '../../src/cli/org-set-slug-args';

const ID = '01900000-0000-7000-8000-000000000001';

describe('parseOrgSetSlugArgs', () => {
  it('sets a slug, lowercased and trimmed', () => {
    expect(parseOrgSetSlugArgs(['--organization', ID, '--slug', ' Island-Tours '])).toEqual({
      organizationId: ID,
      slug: 'island-tours',
    });
  });

  it('clears the slug', () => {
    expect(parseOrgSetSlugArgs(['--organization', ID, '--clear'])).toEqual({
      organizationId: ID,
      slug: null,
    });
  });

  it.each([
    [[], '--organization: Required.'],
    [['--organization', 'nope', '--slug', 'abc'], '--organization: Use an organization id.'],
    [['--organization', ID], '--slug or --clear: Required.'],
    [['--organization', ID, '--slug', 'abc', '--clear'], 'not both'],
    [['--organization', ID, '--slug', 'ab'], '--slug: Use at least 3 characters.'],
    [['--organization', ID, '--slug', 'sign-in'], '--slug: This address is reserved.'],
    [['--organization', ID, '--slug=-abc'], '--slug: Use lowercase letters'],
    [['--organization', ID, '--slug', 'abc', 'extra'], 'positional'],
  ])('rejects %j', (argv, message) => {
    expect(() => parseOrgSetSlugArgs(argv)).toThrow(OrgSetSlugArgsError);
    expect(() => parseOrgSetSlugArgs(argv)).toThrow(message);
  });
});
