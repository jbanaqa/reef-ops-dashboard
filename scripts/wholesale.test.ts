import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../app/generated/prisma/client";
import { handle, json, limitedBody } from "../lib/wholesale/http";
import { notifyApplication } from "../lib/wholesale/notification";
import { listApplications, applicationDetail, updateReview } from "../lib/wholesale/review";
import { submitApplication } from "../lib/wholesale/submission";
import { readPermit, MAX_PERMIT_BYTES } from "../lib/wholesale/permit";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";
import { intakeEnabled } from "../lib/wholesale/notification";
import { accessConfig, exchangeLink, issueLink } from "../lib/wholesale/access";

const base = "https://ops.example.test";
const fields = {
  contactName: "Test Contact", companyName: "Sample Shop", email: "reseller@example.test", address1: "Example Road",
  city: "Test City", state: "CA", zip: "01234", phone: "555-555-0123", referral: "Trade show",
  supplierChallenges: "Supply", productInterests: "Clownfish",
};
const pdf = Buffer.from("%PDF-1.7\nexample\n%%EOF");

test("the dedicated signup hostname has no dashboard, inbox or staff APIs", async t => {
  const signup = "https://apply.example.test";
  const env = { WHOLESALE_SIGNUP_ORIGIN:signup, REEF_OPS_PUBLIC_URL:base, WHOLESALE_APPLICATIONS_ENABLED:"true",
    MARKETING_UNSUBSCRIBE_ORIGIN:"https://unsubscribe.example.test", DASHBOARD_AUTH_DISABLED:"true",
    DASHBOARD_USERNAME:"staff", DASHBOARD_PASSWORD:"test-only", RESEND_API_KEY:"mock",
    RESEND_FROM_EMAIL:"test@example.test", WHOLESALE_ADMIN_EMAIL:"team@example.test", WHOLESALE_ACCESS_SECRET:"" };
  const previous = Object.fromEntries(Object.keys(env).map(k => [k,process.env[k]]));
  t.after(() => { for (const [k,v] of Object.entries(previous)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }});
  Object.assign(process.env,env);
  const visit = (path:string, origin=signup) =>
    proxy(new NextRequest(origin+path, {headers:{host:new URL(origin).host}}));
  assert.equal(intakeEnabled(),true);
  assert.equal(visit("/").headers.get("location"),signup+"/wholesale/apply");
  for (const path of ["/wholesale/apply","/wholesale-assets/logo.png","/wholesale-assets/banner.png","/api/wholesale/apply"]) {
    assert.equal(visit(path).status,200);
  }
  for (const path of ["/pick-list","/wholesale","/api/wholesale","/api/wholesale/access","/api/wholesale/export","/api/wholesale/test/permit","/api/marketing"]) {
    assert.equal(visit(path).status,404);
  }
  assert.equal(visit("/wholesale",base).status,401);
  process.env.WHOLESALE_ACCESS_SECRET = randomUUID();
  assert.equal(visit("/wholesale",base).status,200);
  assert.equal(visit("/wholesale",base).headers.get("www-authenticate"),null);
  assert.equal(visit("/wholesale",signup).status,404);
  process.env.WHOLESALE_ACCESS_SECRET = "";
  assert.equal(visit("/wholesale/apply",env.MARKETING_UNSUBSCRIBE_ORIGIN).status,404);
  const req = new Request("http://localhost/api/wholesale/apply",{method:"POST", headers:{origin:signup}});
  assert.equal((await handle(req, async () => json({ok:true}),"signup")).status,200);
  for (const invalid of [base,env.MARKETING_UNSUBSCRIBE_ORIGIN,"notAnOrigin","http://example.test",signup+"/path"]) {
    process.env.WHOLESALE_SIGNUP_ORIGIN=invalid;
    assert.equal(intakeEnabled(),false);
    assert.equal(visit("/wholesale",base).status,401);
  }
});

function submission(id: string, changes: Record<string,string> = {}, file = new Blob([pdf])) {
  const body = new FormData();
  for (const [name,value] of Object.entries({...fields, submissionId:id, ...changes})) body.set(name, value);
  body.set("permit", file, "Example.pdf");
  return new Request(base+"/api/wholesale/apply", {method: "POST", body, headers: {origin: base}});
}

test("staff endpoints require authentication even with general login disabled; POST rejects foreign origins", async () => {
  process.env.DASHBOARD_AUTH_DISABLED = "true";
  process.env.DASHBOARD_USERNAME = "test";
  process.env.DASHBOARD_PASSWORD = "example";
  const authorization = "Basic " + Buffer.from("test:example").toString("base64");
  const run = async () => json({ok:true});
  assert.equal((await handle(new Request(base),run)).status,401);
  assert.equal((await handle(new Request(base,{headers:{authorization}}),run)).status,200);
  for (const origin of ["null","https://bad.example.test",""]) {
    const req = new Request(base,{method:"POST",headers:{authorization,origin}});
    assert.equal((await handle(req,run)).status,403);
    assert.equal((await handle(req,run,"signup")).status,403);
  }
  const body = new Request(base,{method:"POST",body:"hello"});
  await assert.rejects(limitedBody(body,4), {status:413});
});

test("rejects a spoofed or oversized permit and recognizes common formats", async () => {
  assert.throws(()=>readPermit(Buffer.from("<html>"),"pdf"));
  assert.throws(()=>readPermit(pdf,"exe"));
  assert.throws(()=>readPermit(Buffer.alloc(MAX_PERMIT_BYTES+1),"jpg"));
  const png = await readFile("public/wholesale-assets/logo.png");
  assert.equal(readPermit(png,".PNG").mime,"image/png");
  assert.throws(()=>readPermit(png,"pdf"));
});

test("storefront embedding opens only intake on the public email host", async t => {
  const host = "unsubscribe.coralsanonymous.com";
  const origin = "https://" + host;
  const old = process.env;
  process.env = {...old, MARKETING_UNSUBSCRIBE_ORIGIN:origin, WHOLESALE_STOREFRONT_EMBED:"true"};
  t.after(()=> { process.env = old; });
  const visit = (p:string) => proxy(new NextRequest(origin+p, {headers:{host}}));
  assert.equal(visit("/api/marketing/unsubscribe").status,200);
  for (const p of ["/api/wholesale/apply", "/wholesale/apply?embed=1", "/wholesale-assets/banner.png"]) {
    assert.equal(visit(p).status,200);
    assert.match(visit(p).headers.get("content-security-policy") || "", /frame-ancestors 'self' https:\/\/coralsanonymous\.com /);
  }
  for (const p of ["/","/wholesale","/api/wholesale","/api/wholesale/access","/api/wholesale/export","/api/wholesale/1/permit","/api/marketing"]) {
    assert.equal(visit(p).status,404);
  }
  const req = new Request("http://localhost/api/wholesale/apply",{method:"POST", headers:{origin}});
  assert.equal((await handle(req,async()=>json({ok:true}),"signup")).status,200);
  process.env.WHOLESALE_STOREFRONT_EMBED="false";
  assert.equal(visit("/wholesale/apply").status,404);
  assert.equal(visit("/api/marketing/unsubscribe").status,200);
});

test("isolated intake, private review, idempotency, retries, filtering and edit conflicts", {timeout:60000}, async t => {
  const previousEnv = process.env;
  process.env = {...previousEnv, WHOLESALE_ACCESS_SECRET:randomUUID()};
  t.after(()=> { process.env = previousEnv; });
  const pg = await PGlite.create();
  const socket = new PGLiteSocketServer({db:pg,host:"127.0.0.1",port:0,maxConnections:1});
  await pg.exec(await readFile("prisma/migrations/20261216193000_wholesale_applications/migration.sql","utf8"));
  await socket.start();
  const db = new PrismaClient({adapter:new PrismaPg({connectionString:"postgresql://postgres:postgres@"+socket.getServerConn()+"/postgres",max:1})});
  try {
    const token = randomUUID();
    const invalid: Record<string,string>[] = [{email:"bad"}, {fax:"spam"}, {contactName:" "}, {referral:""}, {submissionId:"bad"}];
    for (const bad of invalid) {
      await assert.rejects(submitApplication(db,submission(token,bad)), {status:400});
    }
    await assert.rejects(submitApplication(db,submission(token,{},new Blob(["not a permit"]))),{field:"permit"});
    assert.equal(await db.wholesaleApplication.count(),0);
    const id = await submitApplication(db,submission(token));
    assert.ok(id);
    assert.equal(await submitApplication(db,submission(token)),null);
    await assert.rejects(submitApplication(db,submission(token,{address1:"Changed"})),{status:409});
    const initial = await applicationDetail(db,id);
    assert.equal(initial.status,"PENDING_APPROVAL");
    assert.equal(initial.hasPermit,true);
    assert.equal(initial.zip,"01234");
    assert.equal(initial.events.length,1);
    assert(!JSON.stringify(initial).includes("sha256"));
    const list = async (search="") => (await listApplications(db,new URL(base+"/?"+search),new URLSearchParams(search).get("q") ?? "")).json();
    assert.equal((await list("q=sample")).total,1);
    assert.equal((await list("q=unrelated")).total,0);
    assert.equal((await list()).counts.ALL,1);
    const change = (status: string,version:number) => updateReview(db,id,new Request(base,{method:"POST",
      headers:{"content-type":"application/json"},body:JSON.stringify({status,version,comment:"Checked"})}));
    await assert.rejects(change("INVALID",1), {status:400});
    const saved = await change("APPROVED",1);
    assert.ok(saved.events[0].comment.endsWith("Checked"));
    assert.equal(saved.setupPending,true);
    assert.equal((await list()).counts.SETUP,1);
    assert.equal((await list()).total,1);
    assert.equal((await list("status=SETUP&q=sample")).total,1);
    assert.equal((await list("status=SETUP&q=unrelated")).total,0);
    await assert.rejects(change("REJECTED",1),{status:409});
    const complete = (version:number) => updateReview(db,id,new Request(base,{method:"POST",
      headers:{"content-type":"application/json"},body:JSON.stringify({status:"APPROVED",version,setupDone:true})}));
    const ready = await complete(2);
    assert.equal(ready.status,"APPROVED");
    assert.equal(ready.setupPending,false);
    assert.ok(ready.setupCompletedAt);
    await assert.rejects(complete(3),{status:400});
    assert.equal((await change("APPROVED",3)).setupPending,false);
    assert.equal((await list()).total,0);
    assert.equal((await list("status=APPROVED")).total,1);
    await change("TRASH",4);
    assert.equal((await list("status=ALL")).total,0);
    assert.equal((await list("status=TRASH")).total,1);
    await change("PENDING",5);
    assert.equal((await list()).total,1);

    Object.assign(process.env,{REEF_OPS_PUBLIC_URL:base,WHOLESALE_ADMIN_EMAIL:"team@example.test",
      RESEND_API_KEY:"test-only",RESEND_FROM_EMAIL:"test@example.test"});
    const requests: RequestInit[] = [];
    const fake: typeof fetch = async (_url,init) => {
      requests.push(init!);
      return requests.length === 1 ? new Response(null,{status:500}) : Response.json({id:"sent"});
    };
    const now = new Date(Date.now()+1000);
    await notifyApplication(db,id,fake,now);
    await notifyApplication(db,id,fake,now);
    assert.equal(requests.length,1);
    assert.equal((await applicationDetail(db,id)).notification,"pending");
    const retry = new Date(+now+310_000);
    await notifyApplication(db,id,fake,retry);
    await notifyApplication(db,id,fake,new Date(+retry+7200_000));
    assert.equal(requests.length,2);
    assert.deepEqual(requests[0].headers,requests[1].headers);
    assert.equal(requests[0].body, requests[1].body);
    const mail=JSON.parse(String(requests[0].body));
    assert.deepEqual(mail.to,["team@example.test"]);
    assert(!String(requests[0].body).includes(fields.email));
    assert(!mail.attachments);
    assert(mail.text.includes(base+"/wholesale?id="+id));
    const config = accessConfig()!;
    assert.equal(config.cookie, "__Host-reef_wholesale");
    const link = new URL(mail.text.split("\n\n")[1]);
    assert.equal(link.searchParams.get("id"),id);
    assert.equal(link.searchParams.has("access"),false);
    const access = new URLSearchParams(link.hash.slice(1)).get("access")!;
    assert.match(access,/^[a-zA-Z0-9_-]{43}$/);
    assert.equal(await exchangeLink(db,config,access.split("").reverse().join("")),null);
    const sessions = await Promise.all([exchangeLink(db,config,access),exchangeLink(db,config,access)]);
    assert.equal(sessions.filter(Boolean).length,1);
    const opaque = JSON.stringify(await db.wholesaleLimit.findMany());
    assert(!opaque.includes(access) && !opaque.includes(sessions.find(Boolean)!));
    const expired = new URL(base+"/wholesale");
    await issueLink(db,config,expired,{id:"expired", submittedAt:new Date(Date.now()-86401_000)});
    assert.equal(await exchangeLink(db,config,expired.hash.slice("#access=".length)),null);
    const fresh = new URL(base+"/wholesale");
    await issueLink(db,config,fresh);
    const before = process.env.WHOLESALE_ADMIN_EMAIL;
    process.env.WHOLESALE_ADMIN_EMAIL = "other@example.test";
    assert.equal(await exchangeLink(db,accessConfig()!,fresh.hash.slice("#access=".length)),null);
    process.env.WHOLESALE_ADMIN_EMAIL = before;
    assert.equal((await applicationDetail(db,id)).notification,"sent");
    const probe = await submitApplication(db,submission(randomUUID(),{
      email:"workflow-check@example.invalid",companyName:"[TEST] Reef Ops workflow check",
    }));
    assert.ok(probe);
    await notifyApplication(db,probe,fake,new Date(Date.now()+1000));
    const testAlert = JSON.parse(String(requests[2].body));
    assert.match(testAlert.subject,/^\[TEST\]/);
    assert.deepEqual(testAlert.to,["team@example.test"]);
    assert(!testAlert.text.includes("example.invalid"));
    for (let i=0;i<3;i++) await submitApplication(db,submission(randomUUID()));
    await assert.rejects(submitApplication(db,submission(randomUUID())), {status:429});
  } finally {
    await db.$disconnect();
    await socket.stop();
    await pg.close();
  }
});
