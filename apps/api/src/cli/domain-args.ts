import { domainNameSchema } from '@agova/validation';

export const DOMAIN_USAGE = [
  'Usage: domain list',
  '       domain check <domain>   checks its records now; prints its names when it may be set up',
  '       domain live <domain>    marks it live, once its certificate is in place',
  '       domain unused <domain>  succeeds only when no business uses it any more',
  'On the server, use ./domain.sh, which runs these around nginx and certbot.',
].join('\n');

const ACTIONS = ['check', 'live', 'unused'] as const;

export type DomainArgs =
  { action: 'list' } | { action: (typeof ACTIONS)[number]; hostname: string };

export class DomainArgsError extends Error {
  constructor(message: string) {
    super(`${message}\n${DOMAIN_USAGE}`);
    this.name = 'DomainArgsError';
  }
}

/** Parses the operator command for businesses' own domains (ADR-0017 decision 8). */
export function parseDomainArgs(argv: string[]): DomainArgs {
  const [name, domain, ...rest] = argv;
  if (name === 'list' && domain === undefined) return { action: 'list' };
  const action = ACTIONS.find((candidate) => candidate === name);
  if (!action || domain === undefined || rest.length > 0) {
    throw new DomainArgsError('Give an action and one domain.');
  }
  const hostname = domainNameSchema.safeParse(domain);
  if (!hostname.success) throw new DomainArgsError('Give a domain such as example.com.');
  return { action, hostname: hostname.data };
}
