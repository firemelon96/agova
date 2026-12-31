-- Emails about a business's own domain (ADR-0017 decision 8), sent like the security warnings.

-- AlterEnum
ALTER TYPE "email_outbox_kind" ADD VALUE 'DOMAIN_CHANGE';
