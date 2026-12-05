import { describe, expect, it } from 'vitest';
import {
  CreateUserArgsError,
  generateTemporaryPassword,
  parseCreateUserArgs,
} from '../../src/cli/create-user-args';

describe('parseCreateUserArgs', () => {
  it('parses --email and --name', () => {
    expect(parseCreateUserArgs(['--email', 'a@example.test', '--name', ' Ana '])).toEqual({
      email: 'a@example.test',
      name: 'Ana',
    });
  });

  it.each([
    [[], '--email is required'],
    [['--email', 'a@example.test'], '--name is required'],
    [['--email', 'not-an-email', '--name', 'Ana'], '--email must be a valid email address'],
    [['--email', 'a@example.test', '--name', '   '], '--name is required'],
  ])('rejects %j', (argv, message) => {
    expect(() => parseCreateUserArgs(argv)).toThrow(CreateUserArgsError);
    expect(() => parseCreateUserArgs(argv)).toThrow(message);
  });

  it('has no --password option, so passwords never reach shell history', () => {
    expect(() =>
      parseCreateUserArgs(['--email', 'a@example.test', '--name', 'Ana', '--password', 'x']),
    ).toThrow(CreateUserArgsError);
  });

  it('rejects positional arguments', () => {
    expect(() => parseCreateUserArgs(['a@example.test'])).toThrow(CreateUserArgsError);
  });
});

describe('generateTemporaryPassword', () => {
  it('returns 24 URL-safe characters, different each time', () => {
    const a = generateTemporaryPassword();
    expect(a).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(generateTemporaryPassword()).not.toBe(a);
  });
});
