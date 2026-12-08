export {
  EmailSendError,
  type EmailMessage,
  type EmailSender,
  type SendOptions,
  type SentEmail,
} from './types';
export { createResendSender, RESEND_EMAILS_URL, type ResendSenderOptions } from './resend';
export { createMemorySender, type MemorySender } from './memory';
export { createOutboxSender, type OutboxSenderOptions } from './outbox';
export { hasUnsafeCharacters, singleLine } from './text';
export { composeEmail, type EmailBlock, type EmailContent } from './layout';
