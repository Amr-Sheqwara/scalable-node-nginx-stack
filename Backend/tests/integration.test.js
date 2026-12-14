const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const rateLimit = require("express-rate-limit");
const { RedisStore } = require("rate-limit-redis");
const db = require("../src/db");
const cache = require("../src/redis");
const { createApp } = require("../src/app");

describe("Integration: Express + PostgreSQL + Redis", () => {
  let app;
  const createdIds = [];

  before(async () => {
    process.env.NODE_ENV = "test";
    await Promise.all([cache.initRedis(), db.initDatabase()]);

    const limiter = rateLimit({
      windowMs: 60 * 1000,
      max: 100,
      standardHeaders: true,
      legacyHeaders: false,
      store: new RedisStore({
        sendCommand: (...args) => cache.client.sendCommand(args)
      })
    });

    app = createApp({ db, cache, rateLimiter: limiter });
  });

  after(async () => {
    for (const id of createdIds) {
      await db.pool.query("DELETE FROM items WHERE id = $1", [id]).catch(() => {});
    }
    await cache.bumpCacheVersion();
    await cache.closeRedis();
    await db.closeDatabase();
  });

  it("GET /api/health reports connected Postgres and Redis", async () => {
    const res = await request(app).get("/api/health");
    assert.equal(res.status, 200);
    assert.equal(res.body.status, "ok");
    assert.equal(res.body.database, "connected");
    assert.equal(res.body.redis, "connected");
  });

  it("performs real CRUD, filtering, Redis caching, and rate limiting", async () => {
    // 1. Prime cache (MISS -> HIT)
    await cache.bumpCacheVersion();
    const list1 = await request(app).get("/api/items?q=IntegrationTestTask");
    assert.equal(list1.status, 200);
    assert.equal(list1.headers["x-cache"], "MISS");
    const rem1 = Number(list1.headers["ratelimit-remaining"]);

    const list2 = await request(app).get("/api/items?q=IntegrationTestTask");
    assert.equal(list2.status, 200);
    assert.equal(list2.headers["x-cache"], "HIT");
    const rem2 = Number(list2.headers["ratelimit-remaining"]);
    assert.equal(rem2, rem1 - 1);

    // 2. Create in Postgres & verify cache invalidation
    const created = await request(app)
      .post("/api/items")
      .send({ name: "IntegrationTestTask", priority: "high" });
    assert.equal(created.status, 201);
    assert.ok(created.body.id);
    createdIds.push(created.body.id);

    const list3 = await request(app).get("/api/items?priority=high&q=IntegrationTestTask");
    assert.equal(list3.status, 200);
    assert.equal(list3.headers["x-cache"], "MISS");
    assert.equal(list3.body.items.length, 1);
    assert.equal(list3.body.items[0].name, "IntegrationTestTask");

    // 3. Update status in Postgres
    const updated = await request(app)
      .patch(`/api/items/${created.body.id}`)
      .send({ status: "done" });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.status, "done");

    // 4. Delete from Postgres & confirm 404 afterward
    const deleted = await request(app).delete(`/api/items/${created.body.id}`);
    assert.equal(deleted.status, 200);

    const missing = await request(app).delete(`/api/items/${created.body.id}`);
    assert.equal(missing.status, 404);
  });
});
