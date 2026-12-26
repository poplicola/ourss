-- CreateTable
CREATE TABLE "solid_connections" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "webId" TEXT NOT NULL,
    "podUrl" TEXT NOT NULL,
    "lastBackupAt" DATETIME,
    "autoBackup" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "solid_connections_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "solid_connections_userId_key" ON "solid_connections"("userId");
