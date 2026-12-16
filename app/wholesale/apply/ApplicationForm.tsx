"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import styles from "./apply.module.css";

const fields = [
  { name: "contactName", label: "Contact's Name", autoComplete: "name" },
  { name: "companyName", label: "Company Name", autoComplete: "organization" },
  { name: "email", label: "Email Address", autoComplete: "email", type: "email", limit: 254 },
  { name: "address1", label: "Shipping Address Line 1", autoComplete: "shipping address-line1" },
  { name: "address2", label: "Shipping Address Line 2", autoComplete: "shipping address-line2", optional: true },
  { name: "city", label: "City", autoComplete: "shipping address-level2" },
  { name: "state", label: "State", autoComplete: "shipping address-level1" },
  { name: "zip", label: "Zip Code", autoComplete: "shipping postal-code", limit: 24 },
  { name: "phone", label: "Cell Number", autoComplete: "tel", type: "tel", limit: 40 },
  { name: "website", label: "Website (Optional)", autoComplete: "url", optional: true, limit: 400 },
];

const referralSources = ["Email", "Facebook", "Google", "Instagram", "Referral", "Tik Tok", "Forum", "Other"];
const questions = [
  { name: "supplierChallenges", label: "What are the challenges/problems you face with your current suppliers?" },
  { name: "productInterests", label: "What are the products you are hoping to find with Corals Anonymous Wholesale?" },
];

function permitIssue(file: File) {
  if (!file.size) return "This file is empty. Please select a copy of your permit.";
  if (file.size > 10 * 1024 * 1024) return "Please select a file no larger than 10 MB.";
  if (!/\.(pdf|jpe?g|png|webp|heic)$/i.test(file.name)) return "Choose a PDF, JPG, PNG, WebP or HEIC file.";
}

const requiredMark = <span aria-hidden="true" className={styles.required}> *</span>;
const retryMessage = "We couldn’t confirm your submission. Check your connection and try again here without refreshing the page.";

const subscribe = () => () => {};
export default function ApplicationForm({ children }: { children: ReactNode }) {
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const [other, setOther] = useState(false);
  const [sending, setSending] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [issue, setIssue] = useState<{ field?: string; message: string } | null>(null);
  const submissionId = useRef<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const confirmation = useRef<HTMLHeadingElement>(null);
  const generalError = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (submitted) {
      confirmation.current?.focus();
      window.scrollTo(0, 0);
    } else if (issue) {
      const control = issue.field && form.current?.elements.namedItem(issue.field);
      if (control instanceof HTMLElement) control.focus();
      else generalError.current?.focus();
    }
  }, [submitted, issue]);

  function errorFor(name?: string) {
    if (!issue || issue.field !== name) return null;
    return (
      <p className={styles.error} id="application-error" role="alert" ref={name ? undefined : generalError} tabIndex={-1}>
        {issue.message}
      </p>
    );
  }

  function fieldProps(name: string) {
    const invalid = issue?.field === name;
    return {
      name,
      id: name,
      "aria-invalid": invalid || undefined,
      "aria-describedby": invalid ? "application-error" : undefined,
    };
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const data = new FormData(event.currentTarget);
    const file = data.get("permit");
    const fileIssue = file instanceof File ? permitIssue(file) : "Please upload your reseller permit.";
    if (fileIssue) return setIssue({ field: "permit", message: fileIssue });

    if (other) data.set("referral", String(data.get("referralOther") ?? "").trim());
    data.delete("referralOther");
    setSending(true);
    setIssue(null);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 120_000);
    try {
      // A retry after a lost response must not create a second application.
      submissionId.current ??= crypto.randomUUID();
      data.set("submissionId", submissionId.current);
      const response = await fetch("/api/wholesale/apply", {
        method: "POST", credentials: "omit", body: data, signal: controller.signal,
      });
      const result = await response.json();
      if (response.ok && result.ok === true) {
        setSubmitted(true);
      } else {
        const field = result.field === "referral" && other ? "referralOther" : result.field;
        const input = field && form.current?.elements.namedItem(field);
        setIssue({
          field: input instanceof HTMLElement && field !== "fax" ? field : undefined,
          message: typeof result.error === "string" ? result.error : retryMessage,
        });
      }
    } catch {
      setIssue({ message: retryMessage });
    } finally {
      window.clearTimeout(timeout);
      setSending(false);
    }
  }

  if (submitted) return (
    <div>
      <h1 ref={confirmation} tabIndex={-1}>Thank you for applying!</h1>
      <p>
        We received your wholesale application and reseller permit. We’ll review them within <strong>5 business days</strong>.
        If approved, our team will contact you with your account and ordering details.
      </p>
      <p>Questions? Email <a href="mailto:wholesale@coralsanonymous.com">wholesale@coralsanonymous.com</a>.</p>
    </div>
  );

  return (
    <>
      {children}
      <form
        ref={form}
        action="/api/wholesale/apply"
        method="post"
        encType="multipart/form-data"
        onSubmit={submit}
        onChangeCapture={event => {
          const target = event.target;
          if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
            if (issue?.field === target.name || (target.name === "referral" && issue?.field === "referralOther")) {
              setIssue(null);
            }
          }
        }}
      >
        <fieldset disabled={sending} className={styles.fields}>
          <input name="fax" type="text" hidden tabIndex={-1} autoComplete="off" />
          {fields.map(({ name, label, autoComplete, type, limit, optional }) => (
            <div key={name}>
              <label htmlFor={name}>{label}{!optional && requiredMark}</label>
              <input
                {...fieldProps(name)}
                type={type ?? "text"}
                className={styles.input}
                autoComplete={autoComplete}
                maxLength={limit ?? 200}
                required={!optional}
              />
              {errorFor(name)}
            </div>
          ))}
          <div>
            <label htmlFor="permit">Please upload a copy of your reseller permit here.{requiredMark}</label>
            <input
              {...fieldProps("permit")}
              type="file"
              required
              accept=".pdf,.png,.jpg,.jpeg,.webp,.heic"
              className={styles.file}
              aria-describedby={issue?.field === "permit" ? "permit-help application-error" : "permit-help"}
              onChange={event => {
                const file = event.target.files?.[0];
                const message = file && permitIssue(file);
                if (message) setIssue({ field: "permit", message });
              }}
            />
            <p className={styles.help} id="permit-help">One PDF, JPG, PNG, WebP or HEIC file, up to 10 MB.</p>
            {errorFor("permit")}
          </div>
          <fieldset className={styles.referral}>
            <legend>How did you hear about us?{requiredMark}</legend>
            {referralSources.map(source => (
              <label className={styles.choice} key={source}>
                <input type="radio" name="referral" value={source} required onChange={() => setOther(source === "Other")} />
                {source}
              </label>
            ))}
            {other && (
              <input
                {...fieldProps("referralOther")}
                aria-label="Other referral source"
                className={styles.input}
                placeholder="Please specify"
                required
                pattern=".*\S.*"
                maxLength={200}
              />
            )}
            {errorFor("referralOther")}
          </fieldset>
          {questions.map(({ name, label }) => (
            <div key={name}>
              <label htmlFor={name}>{label}{requiredMark}</label>
              <textarea {...fieldProps(name)} className={styles.input} rows={3} maxLength={4000} required />
              {errorFor(name)}
            </div>
          ))}
        </fieldset>
        {errorFor()}
        <noscript>Enable JavaScript to submit, or contact wholesale@coralsanonymous.com for help.</noscript>
        <button className={styles.submit} type="submit" disabled={sending || !hydrated}>
          {sending ? "Submitting…" : "Submit"}
        </button>
      </form>
    </>
  );
}
