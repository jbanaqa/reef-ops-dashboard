import { notFound } from "next/navigation";
import ReefmasRewards from "./ReefmasRewards";

export const metadata = { title: "Reefmas rewards | Reef Ops" };

export default async function Page({ searchParams }: {
  searchParams: Promise<{ brand?: string | string[] }>;
}) {
  const { brand } = await searchParams;
  if (brand !== undefined && brand !== "corals-anonymous") notFound();
  return <ReefmasRewards />;
}
