CREATE TABLE "StreetstoreQrisSetting" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "binding" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "StreetstoreQrisInvoice" (
    "id" UUID NOT NULL,
    "paymentId" TEXT NOT NULL,
    "merchantScope" TEXT NOT NULL,
    "staticQrHash" TEXT NOT NULL,
    "baseAmount" INTEGER NOT NULL,
    "payableAmount" INTEGER,
    "qrPayload" TEXT,
    "merchantName" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "state" TEXT NOT NULL DEFAULT 'NEW',
    "transactionIdentity" TEXT,
    "lastCheckedAt" TIMESTAMP(3),
    CONSTRAINT "StreetstoreQrisInvoice_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StreetstoreQrisInvoice_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StreetstoreQrisInvoice_amount_check" CHECK ("baseAmount" > 0 AND ("payableAmount" IS NULL OR "payableAmount" BETWEEN "baseAmount" + 1 AND "baseAmount" + 999))
);
CREATE UNIQUE INDEX "StreetstoreQrisInvoice_paymentId_key" ON "StreetstoreQrisInvoice"("paymentId");
CREATE UNIQUE INDEX "StreetstoreQrisInvoice_transactionIdentity_key" ON "StreetstoreQrisInvoice"("transactionIdentity");
CREATE INDEX "StreetstoreQrisInvoice_state_idx" ON "StreetstoreQrisInvoice"("state");
