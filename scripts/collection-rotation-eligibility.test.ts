import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { NextRequest } from "next/server";

test("rotation uses complete online eligibility from preview through Shopify verification", async t => {
  const db = await PGlite.create();
  const socket = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0, maxConnections: 1 });
  const originalEnv = { ...process.env };
  const original = globalThis.fetch;
  for (const name of [
    "20260714170009_add_collection_rotation", "20260714172531_add_collection_rotation_stars",
    "20260714180348_add_controlled_collection_products","20260727160000_add_weighted_collection_rotation",
    "20260728000000_add_analytics_period_offset","20260730120000_add_controlled_bottom_positions"
  ]) await db.exec(await readFile(`prisma/migrations/${name}/migration.sql`, "utf8"));
  await socket.start();
  const shop = "catalog-test.myshopify.com";
  Object.assign(process.env, {
    DATABASE_URL: `postgresql://postgres:postgres@${socket.getServerConn()}/postgres`,
    SHOPIFY_SHOP_DOMAIN: shop, SHOPIFY_CLIENT_ID: "mock", SHOPIFY_CLIENT_SECRET: "mock",
  });
  const { PrismaClient } = await import("../app/generated/prisma/client");
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const globals = globalThis as typeof globalThis & { prisma?: InstanceType<typeof PrismaClient> };
  const prisma = globals.prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, max: 1 }),
  });
  t.after(async () => {
    globalThis.fetch = original;
    await prisma.$disconnect();
    delete globals.prisma;
    await socket.stop();
    await db.close();
    process.env = originalEnv;
  });
  const {shuffleCollection, undoLastCollectionShuffle} = await import("../lib/collection-rotation");
  const {syncCollectionAnalytics} = await import("../lib/collection-rotation-analytics");
  const {GET} = await import("../app/api/collection-rotation/preview/route");
  const collection = "gid://shopify/Collection/100";
  const gid = (i:number) => "gid://shopify/Product/" + i;
  const initial = [1, 2, 3, 4, 5, 6, 7, 8].map(gid);
  const order = [...initial];
  let stockReads = 0;
  let mutations = 0;
  let incomplete = false;
  let selloutAt = Infinity;
  let corruptPage = false;
  let incompleteCollection = false;
  const page = (id:string, next=false) => {
    const live = (id === gid(2) && stockReads < selloutAt) || (id === gid(7) && next);
    const variant = {
      id: id + (next ? "v2" : "v1"), availableForSale: id !== gid(1),
      inventoryPolicy: id === gid(5) ? "CONTINUE" : "DENY",
      sellableOnlineQuantity: live || id === gid(1) ? 2 : -1,
      inventoryItem: {tracked: id !== gid(6)},
    };
    const more = id === gid(7) && (!next || corruptPage);
    return {id, variants: {nodes: [variant],pageInfo: {hasNextPage: more, endCursor: more ? "next" : null}}};
  };
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(String(url)).hostname,shop);
    if (String(url).endsWith("access_token")) return Response.json({access_token: "mock",expires_in: 3600});
    const {query,variables} = JSON.parse(String(init?.body));
    const data = (value: unknown) => Response.json({data:value});
    if(query.includes("query CollectionProducts(")) return data({collection:{
      id:collection, legacyResourceId:"100",title:"Test",handle:"test",sortOrder:"MANUAL",
      productsCount:{count: order.length + Number(incompleteCollection)},
      products:{pageInfo:{hasNextPage:false,endCursor:null},nodes:order.map(id=>({
        id,legacyResourceId:id.split("/").pop(),title:id,handle:id,featuredImage:null,
        status:id===gid(3)?"ARCHIVED":"ACTIVE",createdAt:"2026-01-01T00:00:00Z",
        onlineStoreUrl:id===gid(4)?null:"https://shop.test/p",
      }))},
    }});
    if(query.includes("query RotationAvailability(")) {
      stockReads++;
      const ids = variables.ids as string[];
      assert.ok(!ids.includes(gid(3)) && !ids.includes(gid(4)));
      return data({nodes: ids.map(id=> incomplete && id===gid(1) ? null : page(id))});
    }
    if(query.includes("query RotationMoreVariants(")) return data({product:page(variables.id,true)});
    if(query.includes("query CollectionRotationSales(")) return data({shopifyqlQuery:{
      parseErrors:[], tableData:{columns:["product_id","product_title","orders","net_items_sold","net_sales"].map(name=>({name})),
        rows:[["1","Unavailable",500,500,5000],["7","Online",2,2,100]]},
    }});
    if(query.includes("mutation ReorderCollectionProducts(")){
      mutations++;
      for(const m of variables.moves) order.splice(Number(m.newPosition),0,order.splice(order.indexOf(m.id),1)[0]);
      return data({collectionReorderProducts:{job:{id:"job"},userErrors:[]}});
    }
    if (query.includes("query ShopifyJob(")) return data({job:{id:"job",done:true}});
    throw Error("Unexpected Shopify request.");
  };
  const pin = (id:number,position:number,zone="TOP")=>({
    shopifyProductId:gid(id), productTitle:gid(id),productHandle:gid(id),position,zone,
  });
  const rotation = await prisma.collectionRotation.create({data:{
    shop, shopifyCollectionId:collection,collectionTitle:"Test", isEnabled:true,controlledTopCount:4,controlledBottomCount:1,
    controlledProducts:{ create:[pin(2,1),pin(4,2),pin(3,3),pin(9,4),pin(6,1,"BOTTOM")] },
  }});
  await t.test("missing reports and incomplete reads stop before a Shopify mutation",async()=>{
    await assert.rejects(shuffleCollection(collection,"Scheduled"),/No complete/);
    await syncCollectionAnalytics("SHOPIFY_REPORTS",30);
    incomplete = true;
    await assert.rejects(shuffleCollection(collection),/Incomplete Shopify availability/);
    incomplete=false;
    corruptPage=true;
    await assert.rejects(shuffleCollection(collection),/Incomplete Shopify availability/);
    corruptPage=false;
    incompleteCollection=true;
    await assert.rejects(shuffleCollection(collection),/Incomplete Shopify collection/);
    incompleteCollection=false;
    assert.equal(mutations,0);
  });
  await t.test("preview orders only buyable products and treats missing sales as zero",async()=>{
    const response=await GET(new NextRequest("https://test.test/api/collection-rotation/preview?collectionId=100"));
    assert.equal(response.status,200);
    const {preview:p}=await response.json();
    assert.equal(p.archivedCount,2);
    assert.equal(p.outOfStockCount,2);
    assert.equal(p.scores.length,4);
    assert.equal(p.scores[0].productId,gid(2));
    assert.equal(p.scores[0].metrics.unitsSold,0);
    assert.equal(p.scores[3].productId,gid(6));
    assert.deepEqual(new Set(p.targetProductIds.slice(0,4)),new Set([2,5,6,7].map(gid)));
    assert.deepEqual(p.targetProductIds.slice(4),[1,3,4,8].map(gid));
    assert.equal(mutations,0);
  });
  await t.test("same IDs with mid-run sellout rebuilds positions and retains pins",async()=>{
    selloutAt=stockReads+2;
    const result=await shuffleCollection(collection,"Scheduled");
    assert.equal(result.controlledAssignedCount,0);
    assert.equal(result.controlledBottomAssignedCount,1);
    assert.deepEqual(result.skippedPins.map(p=>p.reason).sort(),["ARCHIVED","MISSING","SOLD_OUT","UNPUBLISHED"]);
    assert.deepEqual(order.slice(2),[6,1,2,3,4,8].map(gid));
    assert.equal(await prisma.collectionControlledProduct.count({where:{rotationId:rotation.id}}),5);
    const run=await prisma.collectionRotationRun.findUniqueOrThrow({where:{id:result.runId}});
    assert.equal(run.status,"Completed");
    assert.deepEqual(run.shuffledProductIds,order);
    const plan=run.scoringSnapshot as {exposureBasis:string;scores:{productId:string;metrics:{unitsSold:number}}[]};
    assert.equal(plan.exposureBasis,"online-eligible-v1");
    assert.equal(plan.scores.find(s=>s.productId===gid(7))?.metrics.unitsSold,2);
    assert.equal(plan.scores.length,3);
  });
  await t.test("restock resumes pin on a batch run and both saved orders can be undone",async()=>{
    selloutAt=Infinity;
    const previous=[...order];
    await shuffleCollection(collection,"Batch");
    assert.equal(order[0],gid(2));
    assert.equal(order[3],gid(6));
    await undoLastCollectionShuffle(collection);
    assert.deepEqual(order,previous);
    await undoLastCollectionShuffle(collection);
    assert.deepEqual(order,initial);
  });
});
