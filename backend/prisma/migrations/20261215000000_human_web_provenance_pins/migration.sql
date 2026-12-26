-- Human Web provenance receipts, 2-hop blogroll trust graph, Kagi Small Web domain index,
-- and Pin-to-Lens Reading Table persistence for ourss (100% additive, instant on SQLite).

CREATE TABLE IF NOT EXISTS "pinned_lens_articles" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "lensId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "excerpt" TEXT,
    "author" TEXT,
    "siteName" TEXT,
    "siteUrl" TEXT,
    "feedUrl" TEXT,
    "publishedAt" DATETIME,
    "note" TEXT,
    "badgesJson" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pinned_lens_articles_lensId_fkey" FOREIGN KEY ("lensId") REFERENCES "saved_lenses" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "pinned_lens_articles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "pinned_lens_articles_lensId_url_key" ON "pinned_lens_articles"("lensId", "url");
CREATE INDEX IF NOT EXISTS "pinned_lens_articles_lensId_createdAt_idx" ON "pinned_lens_articles"("lensId", "createdAt");

CREATE TABLE IF NOT EXISTS "blogroll_edges" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceFeedId" TEXT NOT NULL,
    "targetDomain" TEXT NOT NULL,
    "targetUrl" TEXT NOT NULL,
    "targetFeedUrl" TEXT,
    "targetTitle" TEXT,
    "edgeKind" TEXT NOT NULL DEFAULT 'outlink',
    "seenCount" INTEGER NOT NULL DEFAULT 1,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "blogroll_edges_sourceFeedId_fkey" FOREIGN KEY ("sourceFeedId") REFERENCES "feeds" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "blogroll_edges_sourceFeedId_targetDomain_key" ON "blogroll_edges"("sourceFeedId", "targetDomain");
CREATE INDEX IF NOT EXISTS "blogroll_edges_targetDomain_idx" ON "blogroll_edges"("targetDomain");

CREATE TABLE IF NOT EXISTS "smallweb_domains" (
    "domain" TEXT NOT NULL PRIMARY KEY,
    "feedUrl" TEXT NOT NULL,
    "title" TEXT,
    "source" TEXT NOT NULL DEFAULT 'kagi-smallweb',
    "syncedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
