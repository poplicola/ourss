-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_user_digest_preferences" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "digestType" TEXT NOT NULL DEFAULT 'personal',
    "emailDigests" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "user_digest_preferences_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_user_digest_preferences" ("createdAt", "digestType", "enabled", "id", "updatedAt", "userId") SELECT "createdAt", "digestType", "enabled", "id", "updatedAt", "userId" FROM "user_digest_preferences";
DROP TABLE "user_digest_preferences";
ALTER TABLE "new_user_digest_preferences" RENAME TO "user_digest_preferences";
CREATE UNIQUE INDEX "user_digest_preferences_userId_key" ON "user_digest_preferences"("userId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
