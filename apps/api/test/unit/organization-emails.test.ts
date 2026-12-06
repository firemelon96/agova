import { describe, expect, it } from 'vitest';
import { memberAddedEmail } from '../../src/organizations/emails';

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
    expect(email.subject).toBe('You were added to Island Tours on AGOVA');
    expect(email.text).toContain('Hello Ana,');
    expect(email.text).toContain('Ben added you to Island Tours on AGOVA as an admin.');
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
