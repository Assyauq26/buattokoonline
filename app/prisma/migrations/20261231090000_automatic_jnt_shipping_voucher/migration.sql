BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "shippingDiscount" INTEGER NOT NULL DEFAULT 0;

INSERT INTO "Coupon" ("id", "code", "discountType", "discountValue", "isActive")
VALUES ('automatic-jnt-shipping', 'JNT-ONGKIR-OTOMATIS', 'PERCENT', 30, TRUE)
ON CONFLICT ("id") DO NOTHING;

COMMIT;
