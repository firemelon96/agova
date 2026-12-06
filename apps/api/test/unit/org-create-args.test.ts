import { describe, expect, it } from 'vitest';
import { OrgCreateArgsError, parseOrgCreateArgs } from '../../src/cli/org-create-args';

describe('parseOrgCreateArgs', () => {
  it('parses the required flags and defaults the timezone and currency', () => {
    expect(
      parseOrgCreateArgs(['--name', ' Island Tours ', '--owner-email', 'Owner@Example.test']),
    ).toEqual({
      name: 'Island Tours',
      ownerEmail: 'owner@example.test',
      timezone: 'Asia/Manila',
      currency: 'PHP',
    });
  });

  it('accepts an ISO 4217 currency in any case and refuses unknown codes', () => {
    const base = ['--name', 'X', '--owner-email', 'o@example.test'];
    expect(parseOrgCreateArgs([...base, '--currency', 'usd']).currency).toBe('USD');
    for (const code of ['ZZZ', 'JPY', 'KWD', 'XAU', 'XTS']) {
      expect(() => parseOrgCreateArgs([...base, '--currency', code])).toThrow(
        '--currency: Use an ISO 4217',
      );
    }
    expect(parseOrgCreateArgs([...base, '--currency', 'EUR']).currency).toBe('EUR');
  });

  it('accepts --owner-name and a canonical timezone', () => {
    expect(
      parseOrgCreateArgs([
        '--name',
        'Island Tours',
        '--owner-email',
        'o@example.test',
        '--owner-name',
        ' Ana ',
        '--timezone',
        'UTC',
      ]),
    ).toEqual({
      name: 'Island Tours',
      ownerEmail: 'o@example.test',
      ownerName: 'Ana',
      timezone: 'UTC',
      currency: 'PHP',
    });
  });

  it('accepts --slug in any case and refuses a reserved or malformed one', () => {
    const base = ['--name', 'X', '--owner-email', 'o@example.test'];
    expect(parseOrgCreateArgs([...base, '--slug', ' Island-Tours ']).slug).toBe('island-tours');
    expect(parseOrgCreateArgs(base)).not.toHaveProperty('slug');
    expect(() => parseOrgCreateArgs([...base, '--slug', 'admin'])).toThrow(
      '--slug: This address is reserved.',
    );
    expect(() => parseOrgCreateArgs([...base, '--slug', 'island--tours'])).toThrow(
      '--slug: Use lowercase letters',
    );
  });

  it.each([
    [[], '--name: Required.'],
    [['--name', 'X'], '--owner-email: Required.'],
    [['--name', '  ', '--owner-email', 'o@example.test'], '--name: Enter the organization name.'],
    [['--name', 'X'.repeat(201), '--owner-email', 'o@example.test'], '--name: Use at most 200'],
    [['--name', 'X', '--owner-email', 'nope'], '--owner-email: Enter a valid email address.'],
    [
      ['--name', 'X', '--owner-email', 'o@example.test', '--owner-name', ' '],
      '--owner-name: Enter their name.',
    ],
    [
      ['--name', 'X', '--owner-email', 'o@example.test', '--owner-name', 'A'.repeat(101)],
      '--owner-name: Use at most 100 characters.',
    ],
    [
      ['--name', 'X', '--owner-email', 'o@example.test', '--timezone', 'Mars/Base'],
      '--timezone: Use an IANA',
    ],
    [
      ['--name', 'X', '--owner-email', 'o@example.test', '--timezone', 'US/Pacific'],
      '--timezone: Use an IANA',
    ],
    [
      ['--name', 'X', '--owner-email', 'o@example.test', '--role', 'ADMIN'],
      "Unknown option '--role'",
    ],
    [['--name', 'X', '--owner-email', 'o@example.test', 'extra'], 'positional'],
  ])('rejects %j', (argv, message) => {
    expect(() => parseOrgCreateArgs(argv)).toThrow(OrgCreateArgsError);
    expect(() => parseOrgCreateArgs(argv)).toThrow(message);
  });
});
