-- The first updated worker to claim a scan sets this once. Do not reset the
-- campaign start, the live issuance boundary or any existing reward.
ALTER TABLE "ReefmasSync" ADD COLUMN "cartTiersFrom" TIMESTAMP(3);
