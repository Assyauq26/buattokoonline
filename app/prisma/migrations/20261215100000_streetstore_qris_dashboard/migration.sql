ALTER TABLE "StreetstoreQrisSetting" ADD COLUMN "staticPayload" TEXT, ADD COLUMN "merchantId" TEXT;
ALTER TABLE "StreetstoreQrisInvoice" ADD COLUMN "staticQrPayload" TEXT;
