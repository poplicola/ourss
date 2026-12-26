-- AlterTable
ALTER TABLE "feeds" ADD COLUMN "etag" TEXT;
ALTER TABLE "feeds" ADD COLUMN "lastModified" TEXT;
ALTER TABLE "feeds" ADD COLUMN "failCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "feeds" ADD COLUMN "nextFetchAt" DATETIME;

-- AlterTable
ALTER TABLE "articles" ADD COLUMN "contentHash" TEXT;
