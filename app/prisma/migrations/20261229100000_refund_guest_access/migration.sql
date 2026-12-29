-- Additive: no historic order, bank details or external reference is rewritten.
ALTER TABLE "OrderResolution"
  ADD COLUMN "bankAccessHash" TEXT,
  ADD COLUMN "bankAccessCipher" TEXT,
  ADD COLUMN "bankAccessExpiresAt" TIMESTAMP(3),
  ADD COLUMN "bankAccessRevokedAt" TIMESTAMP(3),
  ADD COLUMN "bankAccessRequestKey" TEXT;
CREATE UNIQUE INDEX "OrderResolution_bankAccessHash_key" ON "OrderResolution"("bankAccessHash");
