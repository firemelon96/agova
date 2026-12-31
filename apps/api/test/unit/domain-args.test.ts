import { describe, expect, it } from 'vitest';
import { DomainArgsError, parseDomainArgs } from '../../src/cli/domain-args';

describe('parseDomainArgs', () => {
  it('reads an action and a domain', () => {
    expect(parseDomainArgs(['list'])).toEqual({ action: 'list' });
    for (const action of ['check', 'live', 'unused']) {
      expect(parseDomainArgs([action, 'https://www.ElNido.com/'])).toEqual({
        action,
        hostname: 'elnido.com',
      });
    }
  });

  it.each([
    [[]],
    [['list', 'elnido.com']],
    [['check']],
    [['remove', 'elnido.com']],
    [['live', 'elnido.com', 'other.com']],
    [['live', 'elnido.com; rm -rf /']],
  ])('rejects %j', (argv) => {
    expect(() => parseDomainArgs(argv)).toThrow(DomainArgsError);
  });
});
