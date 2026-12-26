-- AlterTable
ALTER TABLE "articles" ADD COLUMN "archivedAt" DATETIME;

-- AlterTable
ALTER TABLE "digests" ADD COLUMN "recapItems" TEXT;

-- CreateIndex
CREATE INDEX "articles_archivedAt_idx" ON "articles"("archivedAt");
