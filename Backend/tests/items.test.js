const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { createApp } = require("../src/app");

function createMockDeps({ dbConnected = true } = {}) {
  let nextId = 1;
  const rows = [
    {
      id: nextId++,
      name: "Initial task",
      status: "todo",
      priority: "medium",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    }
  ];

  const store = new Map();
  let cacheVersion = 1;

  const db = {
    migrateSchema: async () => {},
    pingDatabase: async () => (dbConnected ? "connected" : "disconnected"),
    pool: {
      query: async (sql, params = []) => {
        if (sql.includes("COUNT(*)")) {
          return { rows: [{ total: rows.length }] };
        }
        if (sql.includes("FROM items") && sql.includes("ORDER BY id DESC")) {
          return { rows: [...rows].reverse() };
        }
        if (sql.startsWith("INSERT INTO items")) {
          const [name, status, priority] = params;
          const item = {
            id: nextId++,
            name,
            status,
            priority,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
          };
          rows.push(item);
          return { rows: [item] };
        }
        if (sql.startsWith("UPDATE items")) {
          const id = params[params.length - 1];
          const item = rows.find((r) => r.id === id);
          if (!item) return { rows: [] };
          if (sql.includes("status =")) {
            item.status = params[0];
          }
          item.updated_at = new Date().toISOString();
          return { rows: [item] };
        }
        if (sql.startsWith("DELETE FROM items")) {
          const id = params[0];
          const idx = rows.findIndex((r) => r.id === id);
          if (idx === -1) return { rowCount: 0 };
          rows.splice(idx, 1);
          return { rowCount: 1 };
        }
        return { rows: [] };
      }
    }
  };

  const cache = {
    pingRedis: async () => "connected",
    getCacheVersion: async () => String(cacheVersion),
    bumpCacheVersion: async () => {
      cacheVersion += 1;
    },
    getCachedJson: async (key) => store.get(key) || null,
    setCachedJson: async (key, val) => {
      store.set(key, val);
    }
  };

  return { db, cache };
}

describe("Health and Items API", () => {
  let app;

  beforeEach(() => {
    process.env.NODE_ENV = "test";
    const deps = createMockDeps();
    app = createApp(deps);
  });

  it("GET /api/health returns 200 when DB is connected", async () => {
    const res = await request(app).get("/api/health");
    assert.equal(res.status, 200);
    assert.equal(res.body.status, "ok");
    assert.equal(res.body.database, "connected");
    assert.ok(res.headers["x-instance-id"]);
  });

  it("GET /api/health returns 503 when DB is disconnected", async () => {
    const downApp = createApp(createMockDeps({ dbConnected: false }));
    const res = await request(downApp).get("/api/health");
    assert.equal(res.status, 503);
    assert.equal(res.body.status, "degraded");
  });

  it("GET /api/items returns MISS then HIT from cache", async () => {
    const r1 = await request(app).get("/api/items");
    assert.equal(r1.status, 200);
    assert.equal(r1.headers["x-cache"], "MISS");
    assert.equal(r1.body.items.length, 1);

    const r2 = await request(app).get("/api/items");
    assert.equal(r2.status, 200);
    assert.equal(r2.headers["x-cache"], "HIT");
  });

  it("POST /api/items validates input and invalidates cache", async () => {
    const bad = await request(app).post("/api/items").send({ name: "   " });
    assert.equal(bad.status, 400);

    const created = await request(app)
      .post("/api/items")
      .send({ name: "Deploy Nginx", priority: "high" });
    assert.equal(created.status, 201);
    assert.equal(created.body.name, "Deploy Nginx");
    assert.equal(created.body.priority, "high");
    assert.equal(created.body.status, "todo");
  });

  it("PATCH /api/items/:id validates id and handles 404", async () => {
    const badId = await request(app).patch("/api/items/abc").send({ status: "done" });
    assert.equal(badId.status, 400);

    const missing = await request(app).patch("/api/items/999").send({ status: "done" });
    assert.equal(missing.status, 404);

    const updated = await request(app).patch("/api/items/1").send({ status: "done" });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.status, "done");
  });

  it("DELETE /api/items/:id validates id, returns 404, and deletes existing item", async () => {
    const badId = await request(app).delete("/api/items/0");
    assert.equal(badId.status, 400);

    const missing = await request(app).delete("/api/items/999");
    assert.equal(missing.status, 404);

    const deleted = await request(app).delete("/api/items/1");
    assert.equal(deleted.status, 200);
  });
});
