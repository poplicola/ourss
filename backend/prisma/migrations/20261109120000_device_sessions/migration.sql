ALTER TABLE "users" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0;
CREATE TABLE "device_sessions" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "userId" TEXT NOT NULL,
 "label" TEXT NOT NULL,
 "refreshHash" TEXT NOT NULL,
 "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "expiresAt" DATETIME NOT NULL,
 "revokedAt" DATETIME,
 CONSTRAINT "device_sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "device_sessions_refreshHash_key" ON "device_sessions"("refreshHash");
CREATE INDEX "device_sessions_userId_idx" ON "device_sessions"("userId");
