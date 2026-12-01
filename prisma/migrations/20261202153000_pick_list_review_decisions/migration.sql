CREATE TABLE "PickListDateExclusion" (
    "shop" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "date" VARCHAR(10) NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PickListDateExclusion_pkey" PRIMARY KEY ("shop", "date", "orderId")
);

CREATE INDEX "PickListDateExclusion_shop_orderId_idx" ON "PickListDateExclusion"("shop", "orderId");

CREATE TABLE "PickListMergeChoice" (
    "shop" TEXT NOT NULL,
    "finalOrderId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PickListMergeChoice_pkey" PRIMARY KEY ("shop", "finalOrderId")
);

CREATE TABLE "PickListMergeMember" (
    "shop" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "finalOrderId" TEXT NOT NULL,
    CONSTRAINT "PickListMergeMember_pkey" PRIMARY KEY ("shop", "orderId"),
    CONSTRAINT "PickListMergeMember_shop_finalOrderId_fkey"
        FOREIGN KEY ("shop", "finalOrderId") REFERENCES "PickListMergeChoice"("shop", "finalOrderId")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "PickListMergeMember_shop_finalOrderId_idx" ON "PickListMergeMember"("shop", "finalOrderId");
