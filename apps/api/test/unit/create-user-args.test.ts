import { describe, expect, it } from 'vitest';
import { CreateUserArgsError, parseCreateUserArgs } from '../../src/cli/create-user-args';

describe('parseCreateUserArgs', () => {
  it('parses an invitation (--email and --name)', () => {
    expect(parseCreateUserArgs(['--email', 'a@example.test', '--name', ' Ana '])).toEqual({
      mode: 'invite',
      email: 'a@example.test',
      name: 'Ana',
    });
  });

  it('parses --resend with only --email', () => {
    expect(parseCreateUserArgs(['--resend', '--email', 'a@example.test'])).toEqual({
      mode: 'resend',
      email: 'a@example.test',
    });
  });

  it.each([
    [[], '--email is required'],
    [['--email', 'a@example.test'], '--name is required'],
    [['--email', 'not-an-email', '--name', 'Ana'], '--email must be a valid email address'],
    [['--email', 'a@example.test', '--name', '   '], '--name is required'],
    [['--email', 'a@example.test', '--name', 'A'.repeat(101)], '--name is too long'],
    [['--email', 'a@example.test', '--name', 'Ana\nBen'], '--name must be on one line'],
    [['--resend'], '--email is required'],
    [['--resend', '--email', 'nope'], '--email must be a valid email address'],
    [['--resend', '--email', 'a@example.test', '--name', 'Ana'], '--name cannot be used'],
  ])('rejects %j', (argv, message) => {
    expect(() => parseCreateUserArgs(argv)).toThrow(CreateUserArgsError);
    expect(() => parseCreateUserArgs(argv)).toThrow(message);
  });

  it('has no --password option', () => {
    expect(() =>
      parseCreateUserArgs(['--email', 'a@example.test', '--name', 'Ana', '--password', 'x']),
    ).toThrow("Unknown option '--password'");
  });

  it('rejects positional arguments', () => {
    expect(() => parseCreateUserArgs(['a@example.test'])).toThrow(CreateUserArgsError);
  });
});
