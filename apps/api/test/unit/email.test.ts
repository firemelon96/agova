import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EmailTestArgsError, parseEmailTestArgs, testEmail } from '../../src/cli/email-test-args';
import { createEmailSender } from '../../src/email';

describe('createEmailSender', () => {
  let directory = '';

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it('writes to the outbox directory for the outbox transport', async () => {
    directory = await mkdtemp(join(tmpdir(), 'agova-api-outbox-'));
    const sender = createEmailSender(
      { EMAIL_TRANSPORT: 'outbox', EMAIL_FROM: 'Kumpas <no-reply@agova.localhost>' },
      directory,
    );
    const { id } = await sender.send(testEmail('person@example.test'));
    expect(id.startsWith(directory)).toBe(true);
    expect(await readFile(id, 'utf8')).toContain('Subject: Kumpas test email');
  });

  it('refuses the Resend transport without a key', () => {
    expect(() =>
      createEmailSender({ EMAIL_TRANSPORT: 'resend', EMAIL_FROM: 'Kumpas <a@b.example>' }),
    ).toThrow('RESEND_API_KEY is required');
  });

  it('builds a Resend sender when configured', () => {
    const sender = createEmailSender({
      EMAIL_TRANSPORT: 'resend',
      EMAIL_FROM: 'Kumpas <a@b.example>',
      RESEND_API_KEY: 're_example_key_0123456789',
    });
    expect(typeof sender.send).toBe('function');
  });
});

describe('parseEmailTestArgs', () => {
  it('parses --to', () => {
    expect(parseEmailTestArgs(['--to', 'person@example.test'])).toEqual({
      to: 'person@example.test',
    });
  });

  it.each([
    [[], '--to is required'],
    [['--to', 'nope'], '--to must be a valid email address'],
    [['--to', 'a@example.test', '--cc', 'b@example.test'], "Unknown option '--cc'"],
  ])('rejects %j', (argv, message) => {
    expect(() => parseEmailTestArgs(argv)).toThrow(EmailTestArgsError);
    expect(() => parseEmailTestArgs(argv)).toThrow(message);
  });
});

describe('testEmail', () => {
  it('is plain text without links', () => {
    const email = testEmail('person@example.test', new Date('2026-12-06T00:00:00Z'));
    expect(email.text).toContain('2026-12-06T00:00:00.000Z');
    expect(email.text).not.toMatch(/https?:\/\//);
  });
});
