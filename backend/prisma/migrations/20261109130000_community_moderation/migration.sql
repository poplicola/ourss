ALTER TABLE "users" ADD COLUMN "suspended" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "user_blocks" ("id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL, "blockedUserId" TEXT NOT NULL, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX "user_blocks_userId_blockedUserId_key" ON "user_blocks"("userId", "blockedUserId");
CREATE INDEX "user_blocks_blockedUserId_idx" ON "user_blocks"("blockedUserId");
CREATE TABLE "content_reports" ("id" TEXT NOT NULL PRIMARY KEY, "reporterId" TEXT NOT NULL, "targetType" TEXT NOT NULL, "targetId" TEXT NOT NULL, "targetUserId" TEXT NOT NULL, "reason" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'open', "action" TEXT, "resolvedBy" TEXT, "note" TEXT, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "resolvedAt" DATETIME);
CREATE INDEX "content_reports_status_createdAt_idx" ON "content_reports"("status", "createdAt");
