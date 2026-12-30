import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { NextRequest } from "next/server";

test("Deal Busters preview and scheduled plan use current sellable variant prices only in the authorized collection", async t => {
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
  const shop = "corals-anonymous.myshopify.com";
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
  const {isDealBusters}=await import("../lib/collection-rotation-availability");
  const {getCollectionForRotation}=await import("../lib/collection-rotation");
  const collection="gid://shopify/Collection/265437184160";
  const other="gid://shopify/Collection/100";
  assert.equal(isDealBusters("another-store.myshopify.com",collection),false);
  assert.equal(isDealBusters(shop,other),false);
  const gid=(i:number)=>"gid://shopify/Product/"+i;
  const start=Array.from({length:16},(_,i)=>gid(i+1));
  const order=[...start];
  let requested="",reads=0,mutations=0,priceChangeAt=Infinity;
  let change:"covered"|"missing"|"unchanged"="unchanged";
  // Every call is intercepted locally, including token, job and reorder calls.
  globalThis.fetch=async (url,init)=>{
    assert.equal(new URL(String(url)).hostname,shop);
    if(String(url).endsWith("access_token"))return Response.json({access_token:"mock",expires_in:3600});
    const {query,variables}=JSON.parse(String(init?.body));
    const data=(obj:unknown)=>Response.json({data:obj});
    if(query.includes("query CollectionProducts(")) {
      requested=variables.id;
      return data({collection:{
        id:requested,title:"Deal Busters",handle:"deal-busters",sortOrder:"MANUAL",
        legacyResourceId:requested.split("/").pop(),productsCount:{count:order.length},
        products:{pageInfo:{hasNextPage:false,endCursor:null},nodes:order.map(id=>({
          id,legacyResourceId:id.split("/").pop(),title:id,handle:id,featuredImage:null,
          status:"ACTIVE",createdAt:"2026-01-01T00:00:00Z", onlineStoreUrl:"https://example.test/p",
        }))},
      }});
    }
    if(query.includes("query RotationAvailability(")||query.includes("query RotationMoreVariants(")){
      const next=!!variables.after;
      if (!next) reads++;
      const prices=requested===collection;
      assert.equal(query.includes("price compareAtPrice"),prices);
      const page=(id:string)=>{
        const more=id===gid(13)&&!next;
        const discounted=more||id===gid(14)||id===gid(15)||(id===gid(1)&&reads>=priceChangeAt&&change==="covered");
        const price=id===gid(1)&&reads>=priceChangeAt&&change==="missing"?undefined:discounted?"5.00":"9.00";
        const v={id:id+(next?"v2":"v1"),availableForSale:id!==gid(16),inventoryItem:{tracked:true},
          inventoryPolicy:"DENY",sellableOnlineQuantity:2,...(prices?{price,compareAtPrice:"10.00"}:{})};
        const variants=id===gid(14)?[v,{...v,id:id+"v3",price:"9",sellableOnlineQuantity:0}]:[v];
        return {id,variants:{nodes:variants,pageInfo:{hasNextPage:more,endCursor:more?"next":null}}};
      };
      return data(next?{product:page(variables.id)}:{nodes:variables.ids.map(page)});
    }
    if(query.includes("query CollectionRotationSales(")) return data({shopifyqlQuery:{
      parseErrors:[],tableData:{columns:["product_id","product_title","orders","net_items_sold","net_sales"].map(name=>({name})),
        rows:start.map((id,i)=>[String(i+1),id,1,16-i,100-i])},
    }});
    if(query.includes("mutation ReorderCollectionProducts(")){
      mutations++;
      for(const m of variables.moves)order.splice(Number(m.newPosition),0,order.splice(order.indexOf(m.id),1)[0]);
      return data({collectionReorderProducts:{job:{id:"job"},userErrors:[]}});
    }
    if(query.includes("query ShopifyJob("))return data({job:{id:"job",done:true}});
    throw Error("Unexpected Shopify request");
  };
  const rotation=await prisma.collectionRotation.create({data:{
    shop,shopifyCollectionId:collection,collectionTitle:"Deal Busters",isEnabled:true,
    strategy:"CUSTOM",performanceWeight:100,exposureWeight:0,explorationWeight:0,freshnessWeight:0,
    controlledBottomCount:1,controlledProducts:{create:[{
      shopifyProductId:gid(15),productTitle:"Pinned",productHandle:"pinned",position:1,zone:"BOTTOM",
    }]},
    runs:{create:[{shop,shopifyCollectionId:collection,collectionTitle:"Deal Busters",status:"Completed",
      completedAt:new Date(),previousProductIds:start,shuffledProductIds:start,productCount:start.length}]},
  }});
  await syncCollectionAnalytics("SHOPIFY_REPORTS",30);
  const preview=async(id:string)=>{
    const response=await GET(new NextRequest("https://example.test/api/collection-rotation/preview?collectionId="+id.split("/").pop()));
    const json=await response.json();
    assert.equal(response.status,200,json.error);
    return json.preview;
  };
  await t.test("same handle and title with another ID never gets the price reads or the rule",async()=>{
    assert.equal((await preview(other)).dealBustersDiscovery,undefined);
    assert.ok((await getCollectionForRotation(other)).products.every(p=>p.minimumDiscount===undefined));
  });
  await t.test("multiple pages use the minimum buyable discount and preserve unavailable tails and pins",async()=>{
    const p=await preview(collection);
    assert.equal(p.dealBustersDiscovery.reason,"promoted");
    assert.equal(p.dealBustersDiscovery.fromRank,14);
    assert.equal(p.dealBustersDiscovery.promotedDiscount,50);
    assert.equal(p.scores[3].productId,gid(14));
    assert.equal(p.scores[3].proposedPosition,4);
    assert.equal(p.targetProductIds[13],gid(4));
    assert.deepEqual(p.targetProductIds.slice(-2),[gid(15),gid(16)]);
    assert.equal(mutations,0);
  });
  await t.test("a price-only change before applying cancels an unnecessary swap",async()=>{
    change="covered";priceChangeAt=reads+2;
    const result=await shuffleCollection(collection,"Scheduled");
    const saved=await prisma.collectionRotationRun.findUniqueOrThrow({where:{id:result.runId}});
    assert.equal(saved.rotationId,rotation.id);
    assert.equal((saved.scoringSnapshot as {dealBustersDiscovery:{reason:string}}).dealBustersDiscovery.reason,"already-covered");
    assert.deepEqual(order,start);
    assert.equal(mutations,0);
  });
  await t.test("unknown first-four pricing skips discovery",async()=>{
    change="missing";priceChangeAt=0;
    assert.equal((await preview(collection)).dealBustersDiscovery.reason,"unknown-discount");
    assert.equal(mutations,0);
  });
  await t.test("scheduled swap records the verified order and can be undone",async()=>{
    change="unchanged";
    const result=await shuffleCollection(collection,"Scheduled");
    const saved=await prisma.collectionRotationRun.findUniqueOrThrow({where:{id:result.runId}});
    assert.equal(saved.status,"Completed");
    assert.deepEqual(saved.shuffledProductIds,order);
    assert.equal(order[3],gid(14));
    assert.equal(order[13],gid(4));
    assert.deepEqual(order.slice(-2),[gid(15),gid(16)]);
    assert.deepEqual(order.slice(0,3),start.slice(0,3));
    await undoLastCollectionShuffle(collection);
    assert.deepEqual(order,start);
  });
});
