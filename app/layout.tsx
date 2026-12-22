import type { Metadata } from "next";
import { headers } from "next/headers";
import { showScheduling } from "@/lib/scheduling-access";
import "@fontsource-variable/geist";
import "./globals.css";
import "./workspace-shell.css";
import { AppShell } from "./AppShell";
import { SchedulingLink } from "./SchedulingLink";

export const metadata: Metadata = {
  title: "Reef Ops | Corals Anonymous",
  description: "Internal Shopify operations platform for Corals Anonymous.",
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const scheduling = showScheduling({ headers: await headers() });
  return (
    <html lang="en" data-theme="light">

      <body>
        <AppShell>{children}</AppShell>
        {scheduling && <SchedulingLink />}
      </body>
    </html>
  );
}
