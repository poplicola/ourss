-- Replies: a comment can sit under a top-level comment (one level deep).
-- Deleting the top-level comment deletes its replies.
ALTER TABLE "comments" ADD COLUMN "parentId" TEXT REFERENCES "comments" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "comments_parentId_idx" ON "comments"("parentId");
