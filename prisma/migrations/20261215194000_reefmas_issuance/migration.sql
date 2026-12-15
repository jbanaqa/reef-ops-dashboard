-- AlterTable
ALTER TABLE "ReefmasReward" ADD COLUMN     "claimedCents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lastCharacters" TEXT,
ADD COLUMN     "notification" TEXT NOT NULL DEFAULT 'none',
ADD COLUMN     "notifiedAt" TIMESTAMP(3),
ADD COLUMN     "notifyClaimedAt" TIMESTAMP(3),
ADD COLUMN     "reviewHold" TEXT;

-- AlterTable
ALTER TABLE "ReefmasSync" ADD COLUMN     "automationError" TEXT,
ADD COLUMN     "liveFrom" TIMESTAMP(3);
