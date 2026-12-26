-- Hot-path indexes for OuRSS platform queries
CREATE INDEX IF NOT EXISTS "users_suspended_idx" ON "users"("suspended");
CREATE INDEX IF NOT EXISTS "feeds_nextFetchAt_idx" ON "feeds"("nextFetchAt");
CREATE INDEX IF NOT EXISTS "subscriptions_feedId_idx" ON "subscriptions"("feedId");
CREATE INDEX IF NOT EXISTS "subscriptions_userId_folderId_idx" ON "subscriptions"("userId", "folderId");
CREATE INDEX IF NOT EXISTS "articles_feedId_archivedAt_publishedAt_idx" ON "articles"("feedId", "archivedAt", "publishedAt");
CREATE INDEX IF NOT EXISTS "articles_archivedAt_publishedAt_idx" ON "articles"("archivedAt", "publishedAt");
CREATE INDEX IF NOT EXISTS "articles_archivedAt_createdAt_idx" ON "articles"("archivedAt", "createdAt");
CREATE INDEX IF NOT EXISTS "read_articles_articleId_idx" ON "read_articles"("articleId");
CREATE INDEX IF NOT EXISTS "read_articles_userId_readAt_idx" ON "read_articles"("userId", "readAt");
CREATE INDEX IF NOT EXISTS "likes_articleId_idx" ON "likes"("articleId");
CREATE INDEX IF NOT EXISTS "likes_userId_likedAt_idx" ON "likes"("userId", "likedAt");
CREATE INDEX IF NOT EXISTS "shares_articleId_idx" ON "shares"("articleId");
CREATE INDEX IF NOT EXISTS "shares_isPublic_createdAt_idx" ON "shares"("isPublic", "createdAt");
CREATE INDEX IF NOT EXISTS "shares_createdAt_idx" ON "shares"("createdAt");
CREATE INDEX IF NOT EXISTS "friendships_followingId_idx" ON "friendships"("followingId");
CREATE INDEX IF NOT EXISTS "notifications_userId_createdAt_idx" ON "notifications"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "notifications_shareId_idx" ON "notifications"("shareId");
CREATE INDEX IF NOT EXISTS "notifications_commentId_idx" ON "notifications"("commentId");
