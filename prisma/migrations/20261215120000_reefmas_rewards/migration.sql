-- CreateTable
CREATE TABLE "ReefmasReward" (
    "shop" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "orderUpdatedAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3),
    "readyAt" TIMESTAMP(3),
    "customerId" TEXT,
    "firstName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "subtotalCents" INTEGER NOT NULL,
    "rewardCents" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "label" TEXT,
    "issuance" TEXT NOT NULL DEFAULT 'none',
    "claimedAt" TIMESTAMP(3),
    "issuedAt" TIMESTAMP(3),
    "issuedCents" INTEGER NOT NULL DEFAULT 0,
    "giftCardId" TEXT,

    CONSTRAINT "ReefmasReward_pkey" PRIMARY KEY ("shop","orderId")
);

-- CreateTable
CREATE TABLE "ReefmasSync" (
    "shop" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "ruleKey" TEXT NOT NULL,
    "lastSyncAt" TIMESTAMP(3),
    "lastFullAt" TIMESTAMP(3),
    "since" TIMESTAMP(3),
    "until" TIMESTAMP(3),
    "cursor" TEXT,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "error" TEXT,

    CONSTRAINT "ReefmasSync_pkey" PRIMARY KEY ("shop")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReefmasReward_giftCardId_key" ON "ReefmasReward"("giftCardId");

-- CreateIndex
CREATE UNIQUE INDEX "ReefmasReward_shop_label_key" ON "ReefmasReward"("shop", "label");
