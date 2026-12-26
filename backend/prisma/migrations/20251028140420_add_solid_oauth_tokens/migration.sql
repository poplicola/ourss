-- AlterTable
ALTER TABLE "solid_connections" ADD COLUMN "accessToken" TEXT;
ALTER TABLE "solid_connections" ADD COLUMN "idToken" TEXT;
ALTER TABLE "solid_connections" ADD COLUMN "refreshToken" TEXT;
ALTER TABLE "solid_connections" ADD COLUMN "tokenExpiry" DATETIME;
