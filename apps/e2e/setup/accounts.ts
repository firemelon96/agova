import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OUTBOX_DIR, WEB_ORIGIN } from './settings';

/** The emails in the outbox with this header line, newest first, as text. */
export async function emailsWith(header: string): Promise<string[]> {
  // File names start with the time, so the last is the newest. No folder: nothing was sent yet.
  const files = (await readdir(OUTBOX_DIR).catch(() => [])).sort().reverse();
  const emails = await Promise.all(files.map((file) => readFile(join(OUTBOX_DIR, file), 'utf8')));
  return emails.filter((email) => email.split('\n').includes(header));
}

/** The newest email to this address. */
export async function latestEmailTo(address: string): Promise<string> {
  const [email] = await emailsWith(`To: ${address}`);
  if (!email) throw new Error(`No email to ${address} in the outbox.`);
  return email;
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
