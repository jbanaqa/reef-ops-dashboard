import type { Metadata } from "next";
import { PickListWorkspace } from "./PickListWorkspace";

export const metadata: Metadata = { title: "Pick list | Reef Ops" };

export default function PickListPage() {
  return <PickListWorkspace />;
}
