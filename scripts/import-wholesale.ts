import { parseArgs } from "node:util";
import { applyWholesaleImport, prepareWholesaleImport, WholesaleImportError } from "../lib/wholesale/import";

const usage = "Usage: tsx scripts/import-wholesale.ts --file <Formfacade.xlsx> [--permits <directory>] [--apply]";

async function main() {
  const { values } = parseArgs({
    options: { file: { type: "string" }, permits: { type: "string" }, apply: { type: "boolean" } },
  });
  if (!values.file || values.permits === "") throw new WholesaleImportError(usage);
  const plan = await prepareWholesaleImport(values.file, values.permits);
  console.log(plan.summary);
  if (!values.apply) {
    console.log("Dry run only. No database or email service contacted.");
    return;
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new WholesaleImportError("Set DATABASE_URL explicitly for --apply.");
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { PrismaClient } = await import("../app/generated/prisma/client");
  // No Prisma query/error logging: errors may contain applicant data.
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }), log: [] });
  try {
    console.log(await applyWholesaleImport(db, plan));
  } finally {
    await db.$disconnect();
  }
}

main().catch(error => {
  console.error(error instanceof WholesaleImportError ? error.message :
    `Import stopped. Check the input and database configuration; reruns skip existing records.\n${usage}`);
  process.exitCode = 1;
});
