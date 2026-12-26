-- CreateIndex
CREATE UNIQUE INDEX "shares_userId_articleId_key" ON "shares"("userId", "articleId");
