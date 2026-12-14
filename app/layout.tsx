import type { Metadata } from "next";
import "@fontsource-variable/geist";
import "./globals.css";
import "./workspace-shell.css";
import { AppShell } from "./AppShell";

export const metadata: Metadata = {
  title: "Reef Ops | Corals Anonymous",
  description: "Internal Shopify operations platform for Corals Anonymous.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-theme="light">

      <body><AppShell>{children}</AppShell></body>
    </html>
  );
}
