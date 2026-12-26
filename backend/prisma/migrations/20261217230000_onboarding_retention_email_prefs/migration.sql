-- Additive columns for optional onboarding drip, email preferences, and calm Friends return recap.
ALTER TABLE "users" ADD COLUMN "lastFriendsVisitAt" DATETIME;
ALTER TABLE "users" ADD COLUMN "onboardingStepSent" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN "onboardingLastEmailAt" DATETIME;
ALTER TABLE "users" ADD COLUMN "emailActivityNotifications" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "users" ADD COLUMN "emailOnboarding" BOOLEAN NOT NULL DEFAULT true;
