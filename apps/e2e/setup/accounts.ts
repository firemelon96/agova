import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OUTBOX_DIR, WEB_ORIGIN } from './settings';

/** The newest email to this address in the outbox, as text. */
export async function latestEmailTo(address: string): Promise<string> {
  // File names start with the time, so the last is the newest.
  const files = (await readdir(OUTBOX_DIR)).sort().reverse();
  for (const file of files) {
    const content = await readFile(join(OUTBOX_DIR, file), 'utf8');
    if (content.split('\n').includes(`To: ${address}`)) return content;
  }
  throw new Error(`No email to ${address} in the outbox.`);
}

/** The link in an invitation email. */
export async function invitationLink(email: string): Promise<string> {
  const link = /https?:\/\/\S+\/reset-password\/\S+/.exec(await latestEmailTo(email))?.[0];
  if (!link) throw new Error(`The invitation to ${email} has no link.`);
  return link;
}

/** Sets the password with the emailed link's token, as the page it opens does. */
export async function acceptInvitation(email: string, password: string, address: string) {
  const token = new URL(await invitationLink(email)).pathname.split('/').at(-1);
  const res = await fetch(`${WEB_ORIGIN}/api/auth/reset-password`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': address,
      origin: WEB_ORIGIN,
    },
    body: JSON.stringify({ token, newPassword: password }),
  });
  if (!res.ok) throw new Error(`Accepting the invitation to ${email} failed (${res.status}).`);
}
