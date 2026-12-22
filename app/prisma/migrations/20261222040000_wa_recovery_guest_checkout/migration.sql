CREATE TABLE "StoreVerification" (
 "id" TEXT PRIMARY KEY,
 "purpose" TEXT NOT NULL CHECK ("purpose" IN ('reset','account_link','checkout','guest')),
 "browserHash" TEXT NOT NULL,
 "phone" TEXT NOT NULL,
 "centralId" TEXT UNIQUE,
 "userId" TEXT REFERENCES "User"("id") ON DELETE CASCADE,
 "sessionVersion" INTEGER,
 "state" TEXT NOT NULL DEFAULT 'pending',
 "payload" JSONB,
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('UTC',now())
);
CREATE INDEX "StoreVerification_expiresAt_idx" ON "StoreVerification"("expiresAt");
CREATE INDEX "StoreVerification_userId_purpose_state_idx" ON "StoreVerification"("userId","purpose","state");
ALTER TABLE "StoreVerification" ENABLE ROW LEVEL SECURITY;
