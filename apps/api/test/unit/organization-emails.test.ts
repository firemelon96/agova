import { describe, expect, it } from 'vitest';
import {
  adminChangedEmail,
  EMAIL_NAME_MAX_LENGTH,
  memberAddedEmail,
  ownershipReceivedEmail,
  ownershipTransferredEmail,
} from '../../src/organizations/emails';
import { gatewayChangeEmail } from '../../src/payments/emails';

describe('memberAddedEmail', () => {
  const url = 'http://localhost:3000/o/019a0000-0000-7000-8000-000000000001';

  it('names the organization, the inviter and the role, with the link on its own line', () => {
    const email = memberAddedEmail('ana@example.test', 'Ana', {
      organizationName: 'Island Tours',
      inviterName: 'Ben',
      role: 'ADMIN',
      url,
    });
    expect(email.to).toBe('ana@example.test');
    expect(email.subject).toBe('You were added to Island Tours on Kumpas');
    expect(email.text).toContain('Hello Ana,');
    expect(email.text).toContain('Ben added you to Island Tours on Kumpas as an admin.');
    expect(email.text.split('\n')).toContain(url);
    expect(email.text).toContain('you can leave the organization');
  });

  it('calls staff "staff"', () => {
    const { text } = memberAddedEmail('a@example.test', 'A', {
      organizationName: 'O',
      inviterName: 'B',
      role: 'STAFF',
      url,
    });
    expect(text).toContain('as staff.');
  });
});

describe('ownership emails', () => {
  const url = 'http://localhost:3000/o/019a0000-0000-7000-8000-000000000001';

  it('tells the new owner who made them owner, with the link on its own line', () => {
    const email = ownershipReceivedEmail('ana@example.test', 'Ana', {
      organizationName: 'Island Tours',
      previousOwnerName: 'Ben',
      url,
    });
    expect(email.to).toBe('ana@example.test');
    expect(email.subject).toBe('You are now the owner of Island Tours on Kumpas');
    expect(email.text).toContain(
      'Ben made you the owner of Island Tours on Kumpas. Ben is now an admin.',
    );
    expect(email.text.split('\n')).toContain(url);
  });

  it('warns the former owner what to do if it was not them', () => {
    const email = ownershipTransferredEmail('ben@example.test', 'Ben', {
      organizationName: 'Island Tours',
      newOwnerName: 'Ana',
      url,
    });
    expect(email.subject).toBe('You transferred ownership of Island Tours on Kumpas');
    expect(email.text).toContain('moved from you to Ana. You are now an admin.');
    expect(email.text).toContain('Reset your password from the sign-in page');
    expect(email.text.split('\n')).toContain(url);
  });

  it('keeps names on one line', () => {
    const { subject, text } = ownershipTransferredEmail('b@example.test', 'B', {
      organizationName: 'Tours\nhttps://evil.example',
      newOwnerName: 'Ana\r\nhttps://evil.example',
      url,
    });
    expect(subject).not.toMatch(/[\r\n]/);
    expect(text.split('\n')).not.toContain('https://evil.example');
  });
});

describe('long names', () => {
  it(`shortens a person's name to ${EMAIL_NAME_MAX_LENGTH} characters`, () => {
    const long = `Ana ${'Support at evil.example will restore your access. '.repeat(10)}`;
    const { subject, text } = ownershipTransferredEmail('b@example.test', 'B', {
      organizationName: 'Island Tours',
      newOwnerName: long,
      url: 'http://localhost:3000/o/x',
    });
    const shown = text.match(/moved from you to (.*)\. You are now an admin\./)?.[1] ?? '';
    expect(shown).toHaveLength(EMAIL_NAME_MAX_LENGTH);
    expect(shown.endsWith('…')).toBe(true);
    expect(text).not.toContain(long.trim());
    expect(subject).toBe('You transferred ownership of Island Tours on Kumpas');
  });
});

describe('adminChangedEmail (owner decision, 2026-12-08)', () => {
  const url = 'http://localhost:3000/o/019a0000-0000-7000-8000-000000000001';
  const at = new Date('2026-12-08T01:30:00Z');

  it('tells a removed admin who did it and when, in the organization timezone, with no link', () => {
    const email = adminChangedEmail('dana@example.test', 'Dana', {
      action: 'REMOVED',
      organizationName: 'Island Tours',
      byName: 'Ben',
      at,
      timezone: 'Asia/Manila',
      url,
    });
    expect(email.to).toBe('dana@example.test');
    expect(email.subject).toBe('You were removed from Island Tours on Kumpas');
    expect(email.text).toContain(
      'Ben removed you from Island Tours on Kumpas on 8 Dec 2026, 09:30 (Asia/Manila).',
    );
    expect(email.text.split('\n')).not.toContain(url);
    expect(email.text).toContain('contact Ben directly');
  });

  it('tells a demoted admin what they lose, with the link on its own line', () => {
    const email = adminChangedEmail('dana@example.test', 'Dana', {
      action: 'DEMOTED',
      organizationName: 'Island Tours',
      byName: 'Ben',
      at,
      timezone: 'Asia/Manila',
      url,
    });
    expect(email.subject).toBe('You are now staff in Island Tours on Kumpas');
    expect(email.text).toContain('from admin to staff on 8 Dec 2026, 09:30 (Asia/Manila)');
    expect(email.text).toContain('changes to the PayMongo account');
    expect(email.text.split('\n')).toContain(url);
  });

  it('keeps the organization and the names on one line', () => {
    const email = adminChangedEmail('d@example.test', 'Dana\nhttps://evil.example', {
      action: 'REMOVED',
      organizationName: 'Tours\r\nhttps://evil.example',
      byName: 'Ben\nhttps://evil.example',
      at,
      timezone: 'UTC',
      url,
    });
    expect(email.subject).not.toMatch(/[\r\n]/);
    expect(email.text.split('\n')).not.toContain('https://evil.example');
  });
});

describe('the HTML part', () => {
  const url = 'http://localhost:3000/o/019a0000-0000-7000-8000-000000000001';

  it('gives member and ownership emails the shared layout, with names escaped', () => {
    const added = memberAddedEmail('ana@example.test', 'Ana', {
      organizationName: 'Tours <script>x</script>',
      inviterName: 'Ben',
      role: 'STAFF',
      url,
    });
    const received = ownershipReceivedEmail('ana@example.test', 'Ana', {
      organizationName: 'Island Tours',
      previousOwnerName: 'Ben',
      url,
    });
    const transferred = ownershipTransferredEmail('ben@example.test', 'Ben', {
      organizationName: 'Island Tours',
      newOwnerName: 'Ana',
      url,
    });
    for (const email of [added, received, transferred]) {
      expect(email.html).toContain('>Kumpas<');
      expect(email.html).toContain(`href="${url}"`);
    }
    expect(added.html).not.toContain('<script>');
    expect(added.html).toContain('&lt;script&gt;');
  });

  it('keeps the security warnings saved in the outbox plain text (owner decision, 2026-12-08)', () => {
    const at = new Date('2026-12-08T01:30:00Z');
    const admin = adminChangedEmail('d@example.test', 'Dana', {
      action: 'DEMOTED',
      organizationName: 'Island Tours',
      byName: 'Ben',
      at,
      timezone: 'UTC',
      url,
    });
    const gateway = gatewayChangeEmail('d@example.test', {
      organizationName: 'Island Tours',
      timezone: 'UTC',
      change: {
        action: 'CONNECTED',
        mode: 'TEST',
        secretKeyLast4: 'abcd',
        previousSecretKeyLast4: null,
        changedByName: 'Ben',
        createdAt: at,
      },
      url,
    });
    expect(admin.html).toBeUndefined();
    expect(gateway.html).toBeUndefined();
  });
});

describe('the support contact in security emails (owner decision, 2026-12-08)', () => {
  const url = 'http://localhost:3000/o/019a0000-0000-7000-8000-000000000001';
  const at = new Date('2026-12-08T01:30:00Z');
  const support = { name: 'Ana Support', email: 'help@example.test' };
  const line = 'If you need help, contact Kumpas support: Ana Support (help@example.test).';
  const change = {
    action: 'DISCONNECTED' as const,
    mode: 'LIVE' as const,
    secretKeyLast4: 'abcd',
    previousSecretKeyLast4: null,
    changedByName: 'Ben',
    createdAt: at,
  };
  const admin = (s?: typeof support) =>
    adminChangedEmail('d@example.test', 'Dana', {
      action: 'REMOVED',
      organizationName: 'Island Tours',
      byName: 'Ben',
      at,
      timezone: 'UTC',
      url,
      ...(s ? { support: s } : {}),
    });
  const gateway = (s?: typeof support) =>
    gatewayChangeEmail('d@example.test', {
      organizationName: 'Island Tours',
      timezone: 'UTC',
      change,
      url,
      ...(s ? { support: s } : {}),
    });
  const transferred = (s?: typeof support) =>
    ownershipTransferredEmail('ben@example.test', 'Ben', {
      organizationName: 'Island Tours',
      newOwnerName: 'Ana',
      url,
      ...(s ? { support: s } : {}),
    });

  it('names the contact last, on its own line, in each security email when set', () => {
    for (const email of [admin(support), gateway(support), transferred(support)]) {
      expect(email.text.split('\n').at(-1)).toBe(line);
    }
    expect(transferred(support).html).toContain('help@example.test');
  });

  it('leaves the line out when no contact is set', () => {
    for (const email of [admin(), gateway(), transferred()]) {
      expect(email.text).not.toContain('Kumpas support');
    }
  });
});
