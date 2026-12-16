import type { Metadata } from "next";
import Image from "next/image";
import ApplicationForm from "./ApplicationForm";
import styles from "./apply.module.css";

import { intakeEnabled } from "@/lib/wholesale/notification";
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Wholesale Account Signup | Corals Anonymous",
  description: "Apply for a Corals Anonymous wholesale account with your resale business information and current seller’s permit.",
  icons: { icon: "/wholesale-assets/logo.png" },
  robots: { index: false, follow: false },
};

export default async function WholesaleSignupPage({ searchParams }: { searchParams: Promise<{embed?: string}> }) {
  const embedded = (await searchParams).embed === "1";
  return (
    <div className={styles.page} data-embedded={embedded}>
      {!embedded && <header className={styles.header}>
        <Image src="/wholesale-assets/logo.png" alt="" width={49} height={32} unoptimized />
        Corals Anonymous Wholesale
      </header>}
      <main className={styles.card}>
        <div className={styles.content}>
          <Image
            className={styles.banner}
            src="/wholesale-assets/banner.png"
            width={1360}
            height={340}
            sizes="(max-width: 720px) 100vw, 680px"
            loading="eager"
            alt=""
          />
          {!intakeEnabled() ? (
            <>
              <h1>Wholesale Account Signup</h1>
              <p>Online applications are temporarily unavailable. Please contact{" "}
                <a href="mailto:wholesale@coralsanonymous.com">wholesale@coralsanonymous.com</a> for assistance.</p>
            </>
          ) : <ApplicationForm>
            <h1>Wholesale Account Signup</h1>
            <p>To become a wholesale customer for Corals Anonymous, please complete the form below. You’ll need:</p>
            <ul className={styles.requirements}>
              <li>
                <strong>An email address</strong> that has <strong>never</strong> been associated with a Corals Anonymous
                retail purchase or newsletter subscription. A retail account email cannot be used for wholesale registration.
              </li>
              <li><strong>An up-to-date reseller or seller’s permit.</strong></li>
            </ul>
            <p>
              We’ll review your application within <strong>5 business days</strong>. If approved, our customer service
              team will contact you to confirm your account and explain how to place orders and receive discounts.
            </p>
            <p>
              Our free shipping promotion, shipping protection and DOA policies also apply to wholesale customers.
              Please review our shipping and DOA policies for details. Questions? Contact us at{" "}
              <a href="mailto:wholesale@coralsanonymous.com">wholesale@coralsanonymous.com</a>.
            </p>
          </ApplicationForm>}
        </div>
      </main>
    </div>
  );
}
