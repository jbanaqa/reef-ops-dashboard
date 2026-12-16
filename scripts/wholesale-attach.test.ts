import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { MAX_PERMIT_BYTES } from "../lib/wholesale/permit";

const origin = "https://reef.example.test";
const authorization = "Basic " + Buffer.from("staff:example").toString("base64");
const pdf = new Blob(["%PDF-1.4\nsynthetic\n%%EOF"]);
const fields = {
  companyName: "Sample", contactName: "Example", email: "example@example.test", phone: "555-555-1234",
  address1: "123 Test", address2: "", city: "Sample", state: "CA", zip: "01234", website: "",
  referral: "Friend", supplierChallenges: "Stock", productInterests: "Fish",
};

function upload(version = "1", data = pdf, name = "test.pdf") {
  const form = new FormData();
  form.set("version", version);
  form.set("permit", data, name);
  return form;
}

test("staff can recover a missing historical permit exactly once without changing the review or emailing anyone", { timeout: 30_000 }, async () => {
  const pg = await PGlite.create();
  const socket = new PGLiteSocketServer({ db: pg, host: "127.0.0.1", port: 0, maxConnections: 1 });
  await pg.exec(await readFile("prisma/migrations/20261216193000_wholesale_applications/migration.sql", "utf8"));
  await socket.start();
  Object.assign(process.env, {
    DATABASE_URL: "postgresql://postgres:postgres@" + socket.getServerConn() + "/postgres",
    DASHBOARD_AUTH_DISABLED: "true", DASHBOARD_USERNAME: "staff", DASHBOARD_PASSWORD: "example",
  });
  const { prisma } = await import("../lib/wholesale/db");
  try {
    const { POST, GET } = await import("../app/api/wholesale/[id]/permit/route");
    const historical = await prisma.wholesaleApplication.create({
      data: { ...fields, status: "APPROVED", notification: "historical", legacyNumber: 23, legacyId: "archive" },
    });
    const current = await prisma.wholesaleApplication.create({ data: fields });
    const url = origin + "/api/wholesale/" + historical.id + "/permit";
    const post = (body: BodyInit, headers = { origin, authorization }, id = historical.id) =>
      POST(new Request(url, { method: "POST", headers, body }), { params: Promise.resolve({ id }) });
    const get = () => GET(new Request(url, { headers: { authorization } }), { params: Promise.resolve({id: historical.id}) });
    assert.equal((await get()).status, 404);
    assert.equal((await post(upload(), { origin, authorization: "" })).status, 401);
    assert.equal((await post(upload(), { origin: "https://foreign.example.test", authorization })).status, 403);
    assert.equal((await post(upload(), undefined, current.id)).status, 409);
    assert.equal((await post("not multipart")).status, 415);
    assert.equal((await post(upload("0"))).status, 400);
    assert.equal((await post(upload("2"))).status, 409);
    assert.equal((await post(upload("1", new Blob(["<html>not a permit</html>"])))).status, 400);
    assert.equal((await post(upload("1", new Blob([new Uint8Array(MAX_PERMIT_BYTES + 1)])))).status, 413);
    const duplicate = upload();
    duplicate.append("permit", pdf, "second.pdf");
    assert.equal((await post(duplicate)).status, 400);
    assert.equal(await prisma.wholesalePermit.count(), 0);
    assert.equal(await prisma.wholesaleEvent.count(), 0);

    const permit = new Blob(["{\\rtf1 synthetic permit}"]);
    const saved = await post(upload("1", permit, "original.rtf"));
    assert.equal(saved.status, 200);
    assert.equal(saved.headers.get("cache-control"), "private, no-store");
    const detail = await saved.json();
    assert.equal(detail.hasPermit, true);
    assert.equal(detail.status, "APPROVED");
    assert.equal(detail.notification, "historical");
    assert.equal(detail.version, 2);
    assert.equal(detail.events.length, 1);
    assert.equal(detail.events[0].status, "APPROVED");
    assert.match(detail.events[0].comment, /permit attached/i);
    assert.doesNotMatch(JSON.stringify(detail), /synthetic permit|original\.rtf|sha256/);

    assert.equal((await post(upload())).status, 409);
    assert.equal((await post(upload("2"))).status, 409);
    assert.equal(await prisma.wholesaleEvent.count(), 1);
    const downloaded = await get();
    assert.equal(downloaded.status, 200);
    assert.match(downloaded.headers.get("content-disposition") || "", /attachment; filename="permit-23\.rtf"/);
    assert.deepEqual(await downloaded.arrayBuffer(), await permit.arrayBuffer());
  } finally {
    await prisma.$disconnect();
    await socket.stop();
    await pg.close();
  }
});
