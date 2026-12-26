-- Additive columns for per-member @mention/reply email frequency & daily rollup tracking
ALTER TABLE "users" ADD COLUMN "emailActivityFrequency" TEXT NOT NULL DEFAULT 'batched';
ALTER TABLE "users" ADD COLUMN "lastActivityEmailAt" DATETIME;
