-- CreateTable
CREATE TABLE "collaborative_posts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "triggerArticleId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "isPublic" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" DATETIME,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "collaborative_posts_triggerArticleId_fkey" FOREIGN KEY ("triggerArticleId") REFERENCES "articles" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "collaborative_post_authors" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "postId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'contributor',
    "joinedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "collaborative_post_authors_postId_fkey" FOREIGN KEY ("postId") REFERENCES "collaborative_posts" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "collaborative_post_authors_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "collaborative_post_sections" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "postId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "collaborative_post_sections_postId_fkey" FOREIGN KEY ("postId") REFERENCES "collaborative_posts" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "collaborative_post_sections_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "collaborative_posts_triggerArticleId_idx" ON "collaborative_posts"("triggerArticleId");

-- CreateIndex
CREATE INDEX "collaborative_posts_status_publishedAt_idx" ON "collaborative_posts"("status", "publishedAt");

-- CreateIndex
CREATE UNIQUE INDEX "collaborative_post_authors_postId_userId_key" ON "collaborative_post_authors"("postId", "userId");

-- CreateIndex
CREATE INDEX "collaborative_post_sections_postId_order_idx" ON "collaborative_post_sections"("postId", "order");
