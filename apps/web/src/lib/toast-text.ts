/**
 * A message as a toast's title and body (wireframes canvas, Toasts): the first sentence is the
 * title, without its full stop; the rest is the body. "Payment recorded." is the title "Payment
 * recorded"; "PayMongo disconnected. Guests can no longer pay online." adds a body.
 */
export function toastText(message: string): { title: string; description?: string } {
  const text = message.trim();
  const end = text.search(/[.:]\s/);
  if (end === -1) return { title: text.replace(/\.$/, '') };
  const title = text.slice(0, end);
  const rest = text.slice(end + 1).trim();
  return { title, description: rest.charAt(0).toUpperCase() + rest.slice(1) };
}
