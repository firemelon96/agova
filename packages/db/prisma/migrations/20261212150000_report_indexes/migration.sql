-- Basic dashboard reporting (ADR-0016): bookings made and money received in a period.

-- CreateIndex
CREATE INDEX "booking_organizationId_createdAt_idx" ON "booking"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "payment_organizationId_receivedAt_idx" ON "payment"("organizationId", "receivedAt");
