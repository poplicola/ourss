-- CreateTable
CREATE TABLE "licenses" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "licenseKey" TEXT NOT NULL,
    "customerEmail" TEXT NOT NULL,
    "customerName" TEXT,
    "stripeCustomerId" TEXT,
    "stripePaymentId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "machineId" TEXT,
    "instanceUrl" TEXT,
    "activatedAt" DATETIME,
    "lastSeenAt" DATETIME,
    "lastSeenIp" TEXT,
    "appVersion" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "licenses_licenseKey_key" ON "licenses"("licenseKey");

-- CreateIndex
CREATE INDEX "licenses_customerEmail_idx" ON "licenses"("customerEmail");

-- CreateIndex
CREATE INDEX "licenses_status_idx" ON "licenses"("status");
