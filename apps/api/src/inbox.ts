/**
 * The inbox an address reaches, for the per-address limit: lowercased, without a "+tag", and
 * without dots for Gmail, so "a.n.a+1@gmail.com" and "ana@gmail.com" share one allowance
 * (security review, 2026-12-08). Only a limit key: the email still goes to the address given.
 */
export function inboxKey(address: string): string {
  const at = address.lastIndexOf('@');
  if (at < 1) return address.toLowerCase();
  let local = address.slice(0, at).toLowerCase();
  let domain = address.slice(at + 1).toLowerCase();
  const plus = local.indexOf('+');
  if (plus > 0) local = local.slice(0, plus);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replaceAll('.', '');
  return `${local}@${domain}`;
}
