import { prisma } from "../lib/wholesale/db";
import { retryNotifications } from "../lib/wholesale/notification";

retryNotifications(prisma)
  .catch(() => { console.error("[wholesale] Staff alert retry unavailable."); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
