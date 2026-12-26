-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_users" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "displayName" TEXT,
    "bio" TEXT,
    "avatar" TEXT,
    "role" TEXT NOT NULL DEFAULT 'user',
    "isAdmin" BOOLEAN NOT NULL DEFAULT false,
    "articlesReadCount" INTEGER NOT NULL DEFAULT 0,
    "firstLoginAt" DATETIME,
    "hasSeenWelcomeTour" BOOLEAN NOT NULL DEFAULT false,
    "hasSeenMastodonFeature" BOOLEAN NOT NULL DEFAULT false,
    "pushToken" TEXT,
    "colorTheme" TEXT NOT NULL DEFAULT 'default',
    "mastodonInstance" TEXT,
    "mastodonAccessToken" TEXT,
    "mastodonAutoPost" BOOLEAN NOT NULL DEFAULT false,
    "defaultPublicShares" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_users" ("articlesReadCount", "avatar", "bio", "colorTheme", "createdAt", "displayName", "email", "firstLoginAt", "hasSeenMastodonFeature", "hasSeenWelcomeTour", "id", "isAdmin", "mastodonAccessToken", "mastodonAutoPost", "mastodonInstance", "password", "pushToken", "role", "updatedAt", "username") SELECT "articlesReadCount", "avatar", "bio", "colorTheme", "createdAt", "displayName", "email", "firstLoginAt", "hasSeenMastodonFeature", "hasSeenWelcomeTour", "id", "isAdmin", "mastodonAccessToken", "mastodonAutoPost", "mastodonInstance", "password", "pushToken", "role", "updatedAt", "username" FROM "users";
DROP TABLE "users";
ALTER TABLE "new_users" RENAME TO "users";
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
