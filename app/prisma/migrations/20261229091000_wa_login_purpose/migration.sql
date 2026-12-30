ALTER TABLE "StoreVerification" DROP CONSTRAINT "StoreVerification_purpose_check";
ALTER TABLE "StoreVerification" ADD CONSTRAINT "StoreVerification_purpose_check" CHECK ("purpose" IN ('reset','account_link','checkout','guest','login'));
