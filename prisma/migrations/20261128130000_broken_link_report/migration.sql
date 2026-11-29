CREATE TABLE "BrokenLinkReportState" (
    "id" TEXT NOT NULL,
    "report" JSONB,
    "nextScanAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),

    CONSTRAINT "BrokenLinkReportState_pkey" PRIMARY KEY ("id")
);
