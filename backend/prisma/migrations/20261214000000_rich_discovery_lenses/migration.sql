-- Rich discovery, saved lenses, subscription cadence, and SQLite FTS5 article index

ALTER TABLE "subscriptions" ADD COLUMN "cadence" TEXT NOT NULL DEFAULT 'today';

CREATE TABLE "saved_lenses" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "description" TEXT,
    "cadence" TEXT NOT NULL DEFAULT 'lens',
    "isShared" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "saved_lenses_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "saved_lenses_userId_idx" ON "saved_lenses"("userId");
CREATE INDEX "saved_lenses_isShared_updatedAt_idx" ON "saved_lenses"("isShared", "updatedAt");

CREATE TABLE "discovered_sources" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "url" TEXT NOT NULL,
    "feedUrl" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "siteUrl" TEXT,
    "imageUrl" TEXT,
    "sourceType" TEXT NOT NULL DEFAULT 'footnote',
    "citedCount" INTEGER NOT NULL DEFAULT 1,
    "citedByJson" TEXT,
    "sampleArticleId" TEXT,
    "cadenceLabel" TEXT,
    "lastPostAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "discovered_sources_url_key" ON "discovered_sources"("url");
CREATE INDEX "discovered_sources_citedCount_idx" ON "discovered_sources"("citedCount");

CREATE VIRTUAL TABLE IF NOT EXISTS "articles_fts" USING fts5(
  title,
  excerpt,
  content,
  author,
  content='articles',
  content_rowid='rowid'
);

CREATE TABLE IF NOT EXISTS "articles_fts_meta" (
  "id" INTEGER NOT NULL PRIMARY KEY CHECK ("id" = 1),
  "backfill_floor_rowid" INTEGER NOT NULL DEFAULT 0,
  "completed" INTEGER NOT NULL DEFAULT 0
);

-- Small databases (<= 5,000 articles: tests, demo, fresh installs) index inline immediately.
-- Large existing databases defer indexing to the non-blocking background backfill worker so
-- container startup and /readyz stay under a few seconds.
-- Invariant at every instant: a rowid is indexed in articles_fts iff rowid >= backfill_floor_rowid.
INSERT OR REPLACE INTO "articles_fts_meta" ("id", "backfill_floor_rowid", "completed")
VALUES (
  1,
  CASE
    WHEN NOT EXISTS (SELECT 1 FROM "articles" LIMIT 1 OFFSET 5000) THEN 0
    ELSE COALESCE((SELECT MAX(rowid) FROM "articles"), 0) + 1
  END,
  CASE
    WHEN NOT EXISTS (SELECT 1 FROM "articles" LIMIT 1 OFFSET 5000) THEN 1
    ELSE 0
  END
);

INSERT INTO "articles_fts"(rowid, title, excerpt, content, author)
SELECT rowid, title, excerpt, content, author
FROM "articles"
WHERE (SELECT completed FROM "articles_fts_meta" WHERE id = 1) = 1;

CREATE TRIGGER IF NOT EXISTS "articles_fts_ai" AFTER INSERT ON "articles"
WHEN new.rowid >= COALESCE((SELECT backfill_floor_rowid FROM "articles_fts_meta" WHERE id = 1), 0)
BEGIN
  INSERT INTO "articles_fts"(rowid, title, excerpt, content, author)
  VALUES (new.rowid, new.title, new.excerpt, new.content, new.author);
END;

CREATE TRIGGER IF NOT EXISTS "articles_fts_ad" AFTER DELETE ON "articles"
WHEN old.rowid >= COALESCE((SELECT backfill_floor_rowid FROM "articles_fts_meta" WHERE id = 1), 0)
BEGIN
  INSERT INTO "articles_fts"("articles_fts", rowid, title, excerpt, content, author)
  VALUES('delete', old.rowid, old.title, old.excerpt, old.content, old.author);
END;

CREATE TRIGGER IF NOT EXISTS "articles_fts_au" AFTER UPDATE OF title, excerpt, content, author ON "articles"
WHEN old.rowid >= COALESCE((SELECT backfill_floor_rowid FROM "articles_fts_meta" WHERE id = 1), 0)
BEGIN
  INSERT INTO "articles_fts"("articles_fts", rowid, title, excerpt, content, author)
  VALUES('delete', old.rowid, old.title, old.excerpt, old.content, old.author);
  INSERT INTO "articles_fts"(rowid, title, excerpt, content, author)
  VALUES (new.rowid, new.title, new.excerpt, new.content, new.author);
END;
