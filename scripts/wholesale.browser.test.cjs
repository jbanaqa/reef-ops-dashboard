/* eslint-disable @typescript-eslint/no-require-imports */
// Run after build:check. Isolated browser profile, synthetic applicants, in-memory DB;
// the test server gets no live secrets and every outbound fetch is intercepted.
const assert = require("node:assert/strict");
const { readFile, mkdtemp } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const http = require("node:http");
const { PGlite } = require("@electric-sql/pglite");
const { PGLiteSocketServer } = require("@electric-sql/pglite-socket");
const { chromium } = require("playwright");

async function main() {
  const db = await PGlite.create();
  const socket = new PGLiteSocketServer({db, host:"127.0.0.1",port:0,maxConnections:2});
  await db.exec(await readFile("prisma/migrations/20261216193000_wholesale_applications/migration.sql", "utf8"));
  await socket.start();
  const sent = [];
  const realFetch = global.fetch;
  global.fetch = async (url, init) => {
    if (String(url) === "https://api.resend.com/emails") {
      sent.push(JSON.parse(init.body));
      return Response.json({id: "mock-message"});
    }
    if (new URL(url.url || url).hostname !== "127.0.0.1") throw Error("Unexpected external request.");
    return realFetch(url,init);
  };
  const app = require("next")({dev:false,hostname:"127.0.0.1"});
  const server = http.createServer((req,res)=>app.getRequestHandler()(req,res));
  let browser;
  try {
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const origin = "http://127.0.0.1:" + server.address().port;
    Object.assign(process.env, {
      DATABASE_URL: "postgresql://postgres:postgres@" + socket.getServerConn() + "/postgres",
      REEF_OPS_PUBLIC_URL: origin, APP_BASE_URL:origin, MARKETING_UNSUBSCRIBE_ORIGIN:"",
      WHOLESALE_APPLICATIONS_ENABLED:"true", DASHBOARD_AUTH_DISABLED:"true", WHOLESALE_SIGNUP_ORIGIN:"",
      DASHBOARD_USERNAME:"staff", DASHBOARD_PASSWORD:"test-local-only",
      WHOLESALE_ACCESS_SECRET:"local-only-wholesale-access-secret-for-tests",
      RESEND_FROM_EMAIL:"test@example.invalid", RESEND_API_KEY:"local-only",
      WHOLESALE_ADMIN_EMAIL:"team@example.invalid",
    });
    await app.prepare();
    const out = await mkdtemp(join(tmpdir(),"wholesale-preview-"));
    console.log("Preview directory:",out);
    browser = await chromium.launch({channel:process.env.WHOLESALE_TEST_CHANNEL || undefined});
    const page = await browser.newPage({viewport:{width:1280,height:830}});
    page.setDefaultTimeout(9000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(origin+"/wholesale/apply");
    await page.locator("button[type=submit]:enabled").waitFor();
    assert.equal(await page.locator(".reef-sidebar").count(),0);
    await page.waitForFunction(()=>Array.from(document.images).every(i=>i.complete && i.naturalWidth>0));
    await page.screenshot({path:join(out,"apply.png")});
    await page.setViewportSize({width:390,height:844});
    const fits = async p=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    await fits(page);
    await page.screenshot({path:join(out,"apply-mobile.png")});
    await page.goto(origin+"/wholesale/apply?embed=1");
    await page.locator("button[type=submit]:enabled").waitFor();
    await fits(page);
    assert.equal(await page.locator("header").count(),0);
    const fields = {
      contactName:"Taylor Example", companyName:"Pacific Reef Example", email:"applicant@example.invalid",
      address1:"123 Example Blvd", city:"San Diego", state:"CA", zip:"92101", phone:"555-555-0104",
      supplierChallenges:"Dependable stock", productInterests:"Corals and anemones",
    };
    for (const [name,value] of Object.entries(fields)) await page.locator("[name="+name+"]").fill(value);
    await page.getByLabel("Other",{exact:true}).check();
    await page.getByLabel("Other referral source").fill("Trade show");
    const logo = await readFile("public/wholesale-assets/logo.png");
    const permit = page.locator("#permit");
    await permit.setInputFiles({name:"wrong.pdf",mimeType:"application/pdf",buffer:logo});
    const submit = page.locator("button[type=submit]");
    await submit.click();
    await page.getByText(/Please upload a valid PDF/).waitFor();
    assert.equal(await page.locator("#city").inputValue(),fields.city);
    await permit.setInputFiles({name:"example.png",mimeType:"image/png",buffer:logo});
    await submit.click();
    await page.getByText(/We received your wholesale application/).waitFor();
    await page.screenshot({path:join(out,"confirmation.png")});

    // Staff alerts are sent after the signup response. Only follow links to this test server.
    const staffLink = async index => {
      for (let i=0; i<100 && !sent[index]; i++) await delay(50);
      assert.ok(sent[index], "Expected a staff message");
      assert.deepEqual(sent[index].to,["team@example.invalid"]);
      const link = new URL(sent[index].text.match(/https?:\/\/[^\s]+/)?.[0]);
      assert.equal(link.origin,origin);
      assert.equal(link.pathname,"/wholesale");
      assert.match(link.hash,/^#access=.+/);
      assert.ok(!link.searchParams.has("access"));
      return link;
    };
    const landing = await realFetch(origin+"/wholesale");
    assert.equal(landing.status,200);
    assert.equal(landing.headers.get("www-authenticate"),null);
    assert.ok(!(await landing.text()).includes(fields.companyName));
    assert.equal((await realFetch(origin+"/api/wholesale")).status,401);
    const alertLink = await staffLink(0);
    const postAccess = (body, caller = origin) => realFetch(origin+"/api/wholesale/access",{
      method:"POST", headers:{"content-type":"application/json",origin:caller}, body:JSON.stringify(body),
    });
    const exchange = {action:"exchange",token:alertLink.hash.slice("#access=".length)};
    assert.equal((await postAccess(exchange,"https://other.example.test")).status,403);
    assert.equal((await postAccess({action:"request"},"https://other.example.test")).status,403);
    const id = alertLink.searchParams.get("id");
    assert.ok(id);
    const staffPage = await browser.newPage({viewport:{width:1400,height:910}});
    staffPage.setDefaultTimeout(9000);
    staffPage.on("pageerror",e=>errors.push(e.message));
    await staffPage.goto(alertLink.href);
    await staffPage.getByText("Trade show").waitFor();
    assert.equal(staffPage.url(),origin+"/wholesale?id="+id);
    const session = async p => (await p.context().cookies(origin)).find(c => c.name === "reef_wholesale");
    const cookie = await session(staffPage);
    assert.ok(cookie?.httpOnly);
    assert.ok(Math.abs(cookie.expires-Date.now()/1000-30*86400)<60);
    await staffPage.getByRole("button",{name:"Close review"}).click();
    await staffPage.reload();
    assert.equal(await staffPage.getByRole("link",{name:"View signup form"}).getAttribute("href"),"/wholesale/apply");
    const row = staffPage.getByRole("button",{name:/Pacific Reef Example/});
    await row.waitFor();
    await staffPage.screenshot({path:join(out,"inbox.png")});
    await row.click();
    await staffPage.getByText("Trade show").waitFor();
    assert.equal(new URL(staffPage.url()).searchParams.get("id"),id);
    assert.equal(sent.length,1);
    for(const path of ["","/permit"]) {
      assert.equal((await realFetch(origin+"/api/wholesale/"+id+path)).status,401);
    }
    await staffPage.screenshot({path:join(out,"review.png")});
    const download = staffPage.waitForEvent("download");
    await staffPage.getByText("Download permit").click();
    assert.deepEqual(await readFile(await (await download).path()),logo);
    await staffPage.setViewportSize({width:390,height:844});
    await fits(staffPage);
    await staffPage.screenshot({path:join(out,"review-mobile.png")});
    await staffPage.getByLabel("Application status").selectOption("APPROVED");
    await staffPage.getByLabel("Internal note (optional)").fill("Sample reviewed");
    await staffPage.getByRole("button",{name:"Save review"}).click();
    await staffPage.getByText("Review saved").waitFor();
    await staffPage.getByRole("button",{name:"Close review"}).click();
    await staffPage.getByLabel("Filter applications").selectOption("SETUP");
    await row.waitFor();
    await fits(staffPage);
    const csv = staffPage.waitForEvent("download");
    await staffPage.getByRole("button",{name:"Export CSV"}).click();
    assert.match(await readFile(await (await csv).path(),"utf8"),/Pacific Reef Example/);
    await staffPage.setViewportSize({width:1400,height:910});
    await row.click();
    const ready = staffPage.getByLabel(/Account is ready/);
    await ready.waitFor();
    assert.equal(await staffPage.getByRole("link",{name:"Shopify Customers"}).getAttribute("href"),
      "https://admin.shopify.com/store/corals-anonymous/customers");
    await staffPage.screenshot({path:join(out,"setup.png")});
    await ready.check();
    await staffPage.getByRole("button",{name:"Confirm setup"}).click();
    await staffPage.getByText(/Shopify setup last confirmed/).waitFor();
    await staffPage.getByRole("button",{name:"Close review"}).click();
    await staffPage.getByLabel("Filter applications").selectOption("INBOX");
    await staffPage.getByText("No applications need action.").waitFor();
    await staffPage.getByLabel("Filter applications").selectOption("APPROVED");
    await staffPage.getByRole("searchbox").fill("Pacific");
    await row.waitFor();
    await staffPage.goto(alertLink.href);
    await staffPage.getByText(/Review history/).click();
    await staffPage.getByText(/Sample reviewed/).waitFor();
    await staffPage.getByText(/Staff confirmed Shopify/).waitFor();
    await staffPage.getByRole("button",{name:"Close review"}).click();
    await db.exec(`INSERT INTO "WholesaleApplication" ("id", "legacyNumber", "legacyId", "contactName", "companyName",
      "email", "address1", "address2", "city", "state", "zip", "phone", "website", "referral", "supplierChallenges",
      "productInterests", "notification") VALUES ('older', 900, 'example', 'Example Contact', 'Legacy Example',
      'legacy@example.invalid', 'Example Blvd', '', 'Example', 'CA', '01234', '5555550123', '', 'Google', 'Supply', 'Fish', 'historical')`);
    await staffPage.goto(origin+"/wholesale?id=older");
    await staffPage.getByText("Permit not imported.").waitFor();
    assert.equal(await staffPage.getByLabel("Application status").locator('option[value=APPROVED]').evaluate(o => o.disabled),true);
    const blocked = await staffPage.evaluate(async () => (await fetch("/api/wholesale/older", {
      method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({status:"APPROVED",version:1}),
    })).status);
    assert.equal(blocked,400);
    await staffPage.getByLabel("Original permit for #900").setInputFiles({name:"archive.png",mimeType:"image/png",buffer:logo});
    staffPage.once("dialog", dialog => dialog.accept());
    await staffPage.getByRole("button",{name:"Attach permit"}).click();
    await staffPage.getByRole("link",{name:"Download permit"}).waitFor();
    assert.equal(await staffPage.getByLabel("Application status").locator('option[value=APPROVED]').evaluate(o => o.disabled),false);
    await staffPage.getByLabel("Application status").selectOption("REJECTED");
    await staffPage.getByRole("button",{name:"Save review"}).click();
    await staffPage.getByText("Review saved").waitFor();
    assert.equal(sent.length,1);

    // A used alert must not sign another browser in. A fresh link goes only to staff.
    const otherBrowser = await browser.newContext({viewport:{width:390,height:844}});
    const other = await otherBrowser.newPage();
    other.setDefaultTimeout(9000);
    other.on("pageerror",e=>errors.push(e.message));
    const accessResponse = action => other.waitForResponse(r => r.url()===origin+"/api/wholesale/access" &&
      r.request().method()==="POST" && r.request().postDataJSON()?.action===action);
    const replay = accessResponse("exchange");
    await other.goto(alertLink.href);
    assert.ok(!(await replay).ok());
    const resend = other.getByRole("button",{name:/Email a new link/i});
    await resend.waitFor();
    assert.equal(new URL(other.url()).hash,"");
    assert.equal(await session(other),undefined);
    assert.equal((await other.request.get(origin+"/api/wholesale/"+id+"/permit")).status(),401);
    await fits(other);
    const requested = accessResponse("request");
    await resend.click();
    assert.ok((await requested).ok());
    const fresh = await staffLink(1);
    // Ensure the test cannot cross a fixed minute window before the next request.
    const currentMinute = "staff-mail:60000:" + Math.floor(Date.now()/60000);
    await db.query(`INSERT INTO "WholesaleLimit" ("key","expiresAt","attempts") VALUES ($1,NOW() + interval '1 minute',1) ON CONFLICT DO NOTHING`, [currentMinute]);
    assert.equal((await postAccess({action:"request",email:"ignored@example.invalid"})).status,429);
    assert.notEqual(fresh.hash,alertLink.hash);
    assert.equal(fresh.searchParams.get("id"),id);
    await other.goto("about:blank");
    await other.goto(fresh.href);
    await other.getByText("Trade show").waitFor();
    await other.getByRole("button",{name:"Close review"}).click();
    const remembered = await session(other);
    assert.ok(remembered?.httpOnly);
    const extraTab = await other.context().newPage();
    await extraTab.goto(origin+"/wholesale");
    await extraTab.getByRole("button",{name:/Forget this browser/i}).waitFor({timeout:5000});
    const forgotten = accessResponse("forget");
    await other.getByRole("button",{name:/Forget this browser/i}).click();
    assert.ok((await forgotten).ok());
    await resend.waitFor();
    assert.equal(await session(other),undefined);
    await extraTab.getByRole("button",{name:/Email a new link/i}).waitFor({timeout:5000});
    await extraTab.close();
    // Even replaying the previous cookie cannot revive the revoked browser.
    const revoked = await realFetch(origin+"/api/wholesale",{headers:{cookie:remembered.name+"="+remembered.value}});
    assert.equal(revoked.status,401);
    assert.equal((await staffPage.request.get(origin+"/api/wholesale")).status(),200);
    assert.equal(sent.length,2);
    assert.deepEqual(errors,[]);
    process.env.WHOLESALE_APPLICATIONS_ENABLED = "false";
    await page.goto(origin+"/wholesale/apply");
    await page.getByText(/Online applications are temporarily unavailable/).waitFor();
    assert.equal(await page.locator("form").count(),0);
    await staffPage.goto(origin+"/wholesale");
    await staffPage.getByText(/New applications paused/).waitFor();
    await db.exec(`UPDATE "WholesaleLimit" SET "expiresAt" = NOW() - interval '1 minute' WHERE "key" LIKE 'staff-session:%'`);
    assert.equal((await staffPage.request.get(origin+"/api/wholesale")).status(),401);
    assert.equal((await realFetch(origin+"/api/wholesale/apply",{method:"POST",headers:{origin}})).status,503);
    process.env.WHOLESALE_APPLICATIONS_ENABLED = "true";
    const upload = async size => {
      const form = new FormData();
      for(const [name,value] of Object.entries({...fields,referral:"Google",submissionId:crypto.randomUUID()})) form.append(name,value);
      const file = Buffer.alloc(size,32);
      file.write("%PDF-1.7\n");
      file.write("%%EOF",size-5);
      form.append("permit",new Blob([file]),"size-test.pdf");
      return realFetch(origin+"/api/wholesale/apply",{method:"POST",body:form,headers:{origin}});
    };
    assert.equal((await upload(10485761)).status,413);
    const response = await upload(10485760);
    assert.equal(response.status,201,await response.text());
    console.log("Signup, passwordless access, replay prevention, browser revocation, review, setup, search, alerts, permissions, permit recovery, rejection, CSV and file limits passed.");
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    server.close();
    await app.close();
    await socket.stop();
    await db.close();
    global.fetch = realFetch;
  }
}
main().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});
