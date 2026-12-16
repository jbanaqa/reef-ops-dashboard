import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import * as XLSX from "xlsx";
import { listApplications } from "../lib/wholesale/review";

test("private CSV matches the entire filtered inbox without exposing permit contents", {timeout: 30000}, async () => {
  const pg = await PGlite.create();
  await pg.exec(await readFile("prisma/migrations/20261216193000_wholesale_applications/migration.sql","utf8"));
  const socket = new PGLiteSocketServer({db:pg,host:"127.0.0.1",port:0,maxConnections:2});
  await socket.start();
  Object.assign(process.env, {
    DATABASE_URL: "postgresql://postgres:postgres@" + socket.getServerConn() + "/postgres",
    DASHBOARD_AUTH_DISABLED: "true", DASHBOARD_USERNAME: "test", DASHBOARD_PASSWORD: "mock",
  });
  const { prisma } = await import("../lib/wholesale/db");
  const { POST } = await import("../app/api/wholesale/export/route");
  try {
    const origin = "https://ops.example.test";
    const authorization = "Basic " + Buffer.from("test:mock").toString("base64");
    const download = (status: string, q = "", headers = {origin, authorization}) =>
      POST(new Request(origin + "/api/wholesale/export", {
        method: "POST", headers: {"Content-Type":"application/json", ...headers}, body: JSON.stringify({status,q}),
      }));
    assert.equal((await download("ALL","",{origin,authorization:""})).status,401);
    assert.equal((await download("ALL","",{origin:"https://bad.example.test",authorization})).status,403);
    assert.equal((await download("UNKNOWN")).status,400);
    assert.equal((await download("ALL","a".repeat(101))).status,400);

    const fields = {
      contactName: "Zoë", companyName: 'Reef, "Wholesale"', email: "demo@example.test",
      address1: "123 Road", address2: "", city: "City", state: "ME", zip: "01234", phone: "+15555550123",
      website: "", referral: "Google", supplierChallenges: "  =1+1", productInterests: "Fish\nCoral",
    };
    await prisma.wholesaleApplication.createMany({data:[
      ...Array.from({length:26},() => fields),
      {...fields, status:"TRASH"}, {...fields, status:"APPROVED", setupCompletedAt:new Date()},
      {...fields, status:"APPROVED", legacyNumber:12, notification:"historical"},
    ]});
    const setup = await prisma.wholesaleApplication.create({data:{
      ...fields, companyName:"100%_test", status:"APPROVED", setupPending:true,
      permit:{create:{bytes:Buffer.from("private contents"),mime:"application/pdf",sha256:"private hash"}},
      events:{create:[
        {imported:true, createdAt:new Date("2026-01-01T12:00:00Z"), status:"SUBMITTED"},
        {status:"APPROVED", comment:'Staff note, "OK"'},
      ]},
    }});

    async function records(status: string, q = "") {
      const response = await download(status,q);
      assert.equal(response.status,200);
      assert.match(response.headers.get("cache-control")!,/no-store/);
      assert.match(response.headers.get("content-disposition")!,/^attachment; filename="wholesale-applications-.*\.csv"$/);
      const text = await response.text();
      assert.doesNotMatch(text,/private contents|private hash|application\/pdf|\/permit/);
      const book = XLSX.read(text,{type:"string",raw:true});
      const rows = XLSX.utils.sheet_to_json<Record<string,string>>(book.Sheets[book.SheetNames[0]]);
      const list = await listApplications(prisma, new URL(origin + "/?status=" + status), q);
      assert.equal(rows.length,(await list.json()).total);
      return rows;
    }
    assert.equal((await records("ALL")).length,29);
    assert.equal((await records("TRASH")).length,1);
    assert.equal((await records("INBOX")).length,27);
    assert.equal((await records("INBOX","reef")).length,26);
    assert.equal((await records("APPROVED","#12"))[0]["Account setup"],"Not recorded");
    assert.equal((await records("INBOX","%_")).length,1);
    const [row] = await records("SETUP","W-" + setup.number);
    assert.equal(row["Account setup"],"Pending");
    assert.equal(row["Permit on file"],"Yes");
    assert.equal(row.Contact,"Zoë");
    assert.equal(row.Phone,"'+15555550123");
    assert.equal(row["Supplier challenges"],"'  =1+1");
    assert.equal(row["Zip code"],"01234");
    assert.equal(row["Products requested"],"Fish\nCoral");
    assert.match(row["History and staff notes (UTC)"],/^2026-01-01 Submitted\n.*Approved: Staff note, "OK"$/);
  } finally {
    await prisma.$disconnect();
    await socket.stop();
    await pg.close();
  }
});
