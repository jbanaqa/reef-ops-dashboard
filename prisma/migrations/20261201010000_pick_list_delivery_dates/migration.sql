CREATE TABLE "PickListDeliveryDate" (
    "shop" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "date" VARCHAR(10) NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PickListDeliveryDate_pkey" PRIMARY KEY ("shop", "orderId")
);

CREATE INDEX "PickListDeliveryDate_shop_date_idx" ON "PickListDeliveryDate"("shop", "date");
