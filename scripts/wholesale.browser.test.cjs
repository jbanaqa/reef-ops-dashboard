/* eslint-disable @typescript-eslint/no-require-imports */
// Run after build:check. Isolated browser profile, synthetic applicants, in-memory DB;
// the test server gets no live secrets and every outbound fetch is intercepted.
const assert = require("node:assert/strict");
const { readFile, mkdtemp } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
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
  const staff = {username:"staff",password:"test-local-only"};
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
      DASHBOARD_USERNAME:staff.username, DASHBOARD_PASSWORD:staff.password,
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

    const staffPage = await browser.newPage({httpCredentials:staff,viewport:{width:1400,height:910}});
    staffPage.setDefaultTimeout(9000);
    staffPage.on("pageerror",e=>errors.push(e.message));
    for (const path of ["/wholesale","/api/wholesale"]) assert.equal((await realFetch(origin+path)).status,401);
    await staffPage.goto(origin+"/wholesale");
    assert.equal(await staffPage.getByRole("link",{name:"View signup form"}).getAttribute("href"),"/wholesale/apply");
    const row = staffPage.getByRole("button",{name:/Pacific Reef Example/});
    await row.waitFor();
    await staffPage.screenshot({path:join(out,"inbox.png")});
    await row.click();
    await staffPage.getByText("Trade show").waitFor();
    const id = new URL(staffPage.url()).searchParams.get("id");
    assert.ok(id);
    assert.equal(sent.length,1);
    assert.deepEqual(sent[0].to,["team@example.invalid"]);
    assert.ok(sent[0].text.includes("/wholesale?id="+id));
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
    await staffPage.goto(sent[0].text.split("\n\n")[1]);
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
    assert.deepEqual(errors,[]);
    process.env.WHOLESALE_APPLICATIONS_ENABLED = "false";
    await page.goto(origin+"/wholesale/apply");
    await page.getByText(/Online applications are temporarily unavailable/).waitFor();
    assert.equal(await page.locator("form").count(),0);
    await staffPage.goto(origin+"/wholesale");
    await staffPage.getByText(/New applications paused/).waitFor();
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
    console.log("Signup, review, setup, search, alerts, permissions, permit recovery, rejection, CSV and file limits passed.");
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
