-- POS idempotency keys (retried sales / top-ups return the original receipt).
ALTER TABLE "Order" ADD COLUMN "clientRequestId" TEXT;
CREATE UNIQUE INDEX "Order_clientRequestId_key" ON "Order"("clientRequestId");

ALTER TABLE "Payment" ADD COLUMN "clientRequestId" TEXT;
CREATE UNIQUE INDEX "Payment_clientRequestId_key" ON "Payment"("clientRequestId");

-- Partial gate admission: how many people on the booking have come through the gate.
ALTER TABLE "Account" ADD COLUMN "admittedCount" INTEGER NOT NULL DEFAULT 0;

-- Accounts checked in before this migration admitted the whole party.
UPDATE "Account" a SET "admittedCount" = b."headcount"
FROM "Booking" b
WHERE b."id" = a."bookingId" AND a."status" IN ('checked_in', 'expired') AND a."checkedInAt" IS NOT NULL;
