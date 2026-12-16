# Wholesale applications

The public signup is at `/wholesale/apply`; the staff inbox is at `/wholesale`. This does not switch any existing store link, billing plan or Shopify workflow.

## Staff workflow

- Customers submit the business, contact, shipping and purchasing questions with one permit (PDF, JPEG, PNG, WebP or HEIC, up to 10 MiB). The database stores the permit, application and initial status together.
- A staff alert links to the protected application. No permit attachment or applicant information is in that message. A failed alert does not discard a submission. Check the inbox even if email is quiet. The scheduled worker retries pending alerts, up to seven attempts total.
- Verify the business and permit, check whether the email is already used, and record a decision or note. The Needs action inbox holds Pending, Pending for Approval, and new approvals still needing Shopify setup. Historical Completed is distinct from Reviewed (Approved). Existing approvals are not restarted. New approvals require an attached permit.
- Keep the existing Shopify account setup manual: check existing customer/company records, assign contacts, catalog and tax settings as appropriate, then verify that the customer has sign-in instructions. Check previous communications first. Do not assume an email was sent. Confirm setup in Reef Ops to clear the handoff while preserving Approved status. Changing a status does **not** create a Shopify account, change eligibility, or email the applicant.

- The separate B2B Welcoming Email marketing automation depends on an eligible Shopify B2B tag event, not an application decision. Do not enable it as part of migration. The inbox never automatically contacts an applicant.
- Export CSV downloads the current search/filter across all pages, including staff notes but not documents. Treat this as private data. Use All applications for the untrashed records, and Trash separately if needed.

## Transition checklist

1. Get a final unedited Formfacade XLSX (Responses and Response Statuses) and a separate original-document archive matched by Response Id. Keep a second protected copy. Preserve the older Google Forms workbook separately; do not merge overlapping records by name. Never commit exports, signed links or permits.
2. Stage a flat directory of verified, non-symlink files named by numeric Response Id and original extension, e.g. `326.jpeg`. Keep manifests outside that directory. Legacy DOCX, XLSX and RTF are also accepted for import. Independently check the correspondence and scan files before opening. File type checks do not scan for malware.
3. Run `npm run wholesale:import -- --file "/private/Responses.xlsx" --permits "/private/Permits"`. This is an offline validation, even with database credentials present. Check the counts against the export, resolve rows without references and require **zero missing referenced files** before retiring legacy file storage. New intake does not depend on importing old files. Links are neither fetched nor stored in the application.
4. After approval, back up the target Postgres database and apply the migration (the existing start command runs Prisma migrate deploy). Set DATABASE_URL explicitly for the intended database. Only append `--apply` to the validated command for an authorized import. It does not send alerts or overwrite staff decisions. Interrupted runs can resume and attach missing files. Changed records or conflicting files stop the import; investigate rather than overwriting. Staff can attach missing original permits individually in the inbox, once per imported record. Verify the reference before attaching. This preserves the existing decision and records a history entry.
5. On the web service set DASHBOARD_USERNAME and DASHBOARD_PASSWORD to staff-only credentials. The inbox and file routes require these even if DASHBOARD_AUTH_DISABLED is true. On web and scheduler configure DATABASE_URL, RESEND_API_KEY, RESEND_FROM_EMAIL, WHOLESALE_ADMIN_EMAIL (confirm the single staff mailbox) and REEF_OPS_PUBLIC_URL (HTTPS dashboard origin, not the unsubscribe host; APP_BASE_URL is the fallback). Keep WHOLESALE_APPLICATIONS_ENABLED unset until ready for a controlled test, then set to true on both services. Ensure database backups cover permits.
6. For a dedicated customer-facing domain, connect a separate HTTPS hostname to the same web service and set WHOLESALE_SIGNUP_ORIGIN to that origin only (not the dashboard or unsubscribe host). Its root redirects to the form, and staff routes are unavailable on it. Without this setting the signup uses the dashboard’s own origin. Prefer the isolated host and check that other dashboard routes have appropriate access protection before sharing a public link.
7. Test a controlled application, actual staff alert, attachment and review over HTTPS before switching the customer link. Verify the historical totals and compare for new submissions or decisions during the transition. Retain the old service until sign-off. To pause new intake turn off the flag; records remain available. Track pending alerts when pausing retries.

## Storefront embed

For the Corals Anonymous storefront embed set WHOLESALE_STOREFRONT_EMBED=true on web only, using the existing isolated MARKETING_UNSUBSCRIBE_ORIGIN at https://unsubscribe.coralsanonymous.com. No WHOLESALE_SIGNUP_ORIGIN is needed for this arrangement. Embed /wholesale/apply?embed=1 on the Corals Anonymous wholesale page. The public host serves only the form, its two assets, its submit endpoint, framework assets and the existing unsubscribe endpoint. Revert the storefront link before disabling the embed. The staff alert always uses REEF_OPS_PUBLIC_URL.

## Local checks

Run `npm run wholesale:test` for an isolated migration, intake, review, retry and import test. After a production build, run `npm run wholesale:browser` with Playwright Chromium installed (or WHOLESALE_TEST_CHANNEL=chrome for installed Chrome). This suite uses a disposable database, fake alert delivery, synthetic applicant details and a loopback server. Do not supply production data for browser tests.
