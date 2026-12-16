import { after } from "next/server";
import { createPublicSearch } from "@/lib/reef-search/public";

const search = createPublicSearch();

export function GET(request: Request) {
  return search(request, (work) => after(work));
}
