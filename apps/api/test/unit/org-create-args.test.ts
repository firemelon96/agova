import { describe, expect, it } from 'vitest';
import { OrgCreateArgsError, parseOrgCreateArgs } from '../../src/cli/org-create-args';

describe('parseOrgCreateArgs', () => {
  it('parses the required flags and defaults the timezone to Asia/Manila', () => {
    expect(
      parseOrgCreateArgs(['--name', ' Island Tours ', '--owner-email', 'Owner@Example.test']),
    ).toEqual({ name: 'Island Tours', ownerEmail: 'owner@example.test', timezone: 'Asia/Manila' });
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
    });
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
