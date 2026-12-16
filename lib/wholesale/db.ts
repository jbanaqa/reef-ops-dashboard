import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/app/generated/prisma/client";

// Avoid the dashboard's normal Prisma error logging for private application data.
const shared = globalThis as typeof globalThis & { wholesaleDb?: PrismaClient };
function connect() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Missing database configuration.");
  return new PrismaClient({adapter: new PrismaPg({connectionString, max: 2}), log: []});
}
export const prisma = shared.wholesaleDb ??= connect();
