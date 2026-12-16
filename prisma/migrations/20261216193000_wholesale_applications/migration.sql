-- CreateTable
CREATE TABLE "WholesaleApplication" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "submissionId" TEXT,
    "legacyNumber" INTEGER,
    "legacyId" TEXT,
    "legacyFingerprint" TEXT,
    "setupPending" BOOLEAN NOT NULL DEFAULT false,
    "setupCompletedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
    "version" INTEGER NOT NULL DEFAULT 1,
    "contactName" TEXT NOT NULL,
    "companyName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "address1" TEXT NOT NULL,
    "address2" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "zip" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "website" TEXT NOT NULL,
    "referral" TEXT NOT NULL,
    "supplierChallenges" TEXT NOT NULL,
    "productInterests" TEXT NOT NULL,
    "notification" TEXT NOT NULL DEFAULT 'pending',
    "notifyAttempts" INTEGER NOT NULL DEFAULT 0,
    "notifyAfter" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WholesaleApplication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WholesalePermit" (
    "applicationId" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,

    CONSTRAINT "WholesalePermit_pkey" PRIMARY KEY ("applicationId")
);

-- CreateTable
CREATE TABLE "WholesaleEvent" (
    "id" SERIAL NOT NULL,
    "applicationId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "comment" TEXT NOT NULL DEFAULT '',
    "imported" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WholesaleEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WholesaleLimit" (
    "key" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL,

    CONSTRAINT "WholesaleLimit_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "WholesaleApplication_number_key" ON "WholesaleApplication"("number");

-- CreateIndex
CREATE UNIQUE INDEX "WholesaleApplication_submissionId_key" ON "WholesaleApplication"("submissionId");

-- CreateIndex
CREATE UNIQUE INDEX "WholesaleApplication_legacyNumber_key" ON "WholesaleApplication"("legacyNumber");

-- CreateIndex
CREATE UNIQUE INDEX "WholesaleApplication_legacyId_key" ON "WholesaleApplication"("legacyId");

-- CreateIndex
CREATE INDEX "WholesaleApplication_notification_notifyAfter_idx" ON "WholesaleApplication"("notification", "notifyAfter");

-- CreateIndex
CREATE INDEX "WholesaleApplication_status_submittedAt_idx" ON "WholesaleApplication"("status", "submittedAt");

-- CreateIndex
CREATE INDEX "WholesaleApplication_submittedAt_idx" ON "WholesaleApplication"("submittedAt");

-- CreateIndex
CREATE INDEX "WholesaleEvent_applicationId_createdAt_idx" ON "WholesaleEvent"("applicationId", "createdAt");

-- CreateIndex
CREATE INDEX "WholesaleLimit_expiresAt_idx" ON "WholesaleLimit"("expiresAt");

-- AddForeignKey
ALTER TABLE "WholesalePermit" ADD CONSTRAINT "WholesalePermit_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "WholesaleApplication"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleEvent" ADD CONSTRAINT "WholesaleEvent_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "WholesaleApplication"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
