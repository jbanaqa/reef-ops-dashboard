CREATE TABLE "ProductImageAltSweep" (
    "id" TEXT NOT NULL,
    "scanAfter" TEXT,
    "scanPages" INTEGER NOT NULL DEFAULT 0,
    "auditStartedAt" TIMESTAMP(3),
    "pending" JSONB NOT NULL DEFAULT '[]',
    "morePending" BOOLEAN NOT NULL DEFAULT false,
    "lastPhotoId" TEXT,
    "nextRunAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),

    CONSTRAINT "ProductImageAltSweep_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProductImageAltSweepPage" (
    "sweepId" TEXT NOT NULL,
    "page" INTEGER NOT NULL,
    "rows" JSONB NOT NULL,

    CONSTRAINT "ProductImageAltSweepPage_pkey" PRIMARY KEY ("sweepId", "page"),
    CONSTRAINT "ProductImageAltSweepPage_sweepId_fkey" FOREIGN KEY ("sweepId") REFERENCES "ProductImageAltSweep"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
