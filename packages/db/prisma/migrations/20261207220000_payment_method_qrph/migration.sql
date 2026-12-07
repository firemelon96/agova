-- QR Ph payments reported by PayMongo (ADR-0005). Before this, they were recorded as OTHER;
-- those rows are left as they are.
-- AlterEnum
ALTER TYPE "payment_method" ADD VALUE 'QRPH';
