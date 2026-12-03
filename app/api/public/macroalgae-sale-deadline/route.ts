import { prisma } from "@/lib/prisma";
import { assertSpeciesLibraryShop } from "@/lib/species-library";

const storefrontOrigins = new Set([
  "https://www.macroalgaefarms.com",
  "https://macroalgaefarms.com",
  "https://coralsanonymouswholesale.myshopify.com",
  "https://macroalgaefarms.myshopify.com",
]);

export async function GET(request: Request) {
  const origin = request.headers.get("origin");
  const headers = new Headers({ Vary: "Origin", "Cache-Control": "no-store" });

  if (origin) {
    if (!storefrontOrigins.has(origin)) {
      return Response.json({ endsAt: null }, { status: 403, headers });
    }
    headers.set("Access-Control-Allow-Origin", origin);
  }

  try {
    const settings = await prisma.saleRotationSettings.findUnique({
      where: { shop: assertSpeciesLibraryShop() },
      select: {
        enabled: true,
        dryRun: true,
        saleCollectionId: true,
        lastRotatedAt: true,
        rotationIntervalHours: true,
      },
    });

    let endsAt: string | null = null;
    if (settings?.enabled && !settings.dryRun && settings.saleCollectionId && settings.lastRotatedAt) {
      const dueAt = settings.lastRotatedAt.getTime() + settings.rotationIntervalHours * 3_600_000;
      if (dueAt > Date.now()) {
        endsAt = new Date(dueAt).toISOString();
      }
    }

    headers.set("Cache-Control", "public, max-age=30, s-maxage=30");
    return Response.json({ endsAt }, { headers });
  } catch {
    return Response.json({ endsAt: null }, { status: 503, headers });
  }
}
