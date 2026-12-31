import { headers } from 'next/headers';
import { getServerEnv } from '@/env';
import { OWN_DOMAIN_HEADER } from './domain-routing';
import { publicBase, type PublicChannel } from './public-paths';

/** Kumpas's own address when this request is on a business's own domain; null on Kumpas's. */
export async function kumpasOriginOffSite(): Promise<string | null> {
  if (!(await headers()).has(OWN_DOMAIN_HEADER)) return null;
  return getServerEnv().PUBLIC_ORIGIN ?? null;
}

/** What a business's page links start with, on the address the guest is on (publicBase). */
export async function guestBase(slug: string, channel: PublicChannel = 'page'): Promise<string> {
  return publicBase(slug, channel, (await kumpasOriginOffSite()) !== null);
}
