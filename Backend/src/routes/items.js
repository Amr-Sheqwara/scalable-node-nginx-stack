const express = require("express");

const VALID_STATUSES = new Set(["todo", "in_progress", "done"]);
const VALID_PRIORITIES = new Set(["low", "medium", "high"]);

function createItemsRouter({ db, cache }) {
  const router = express.Router();

  // List items with optional status, priority, search, and pagination
  router.get("/", async (req, res, next) => {
    try {
      const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
      const priority = typeof req.query.priority === "string" ? req.query.priority.trim() : "";
      const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
      const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
      const offset = Math.max(Number(req.query.offset) || 0, 0);

      if (status && !VALID_STATUSES.has(status)) {
        return res.status(400).json({ error: "Invalid status filter." });
      }
      if (priority && !VALID_PRIORITIES.has(priority)) {
        return res.status(400).json({ error: "Invalid priority filter." });
      }

      const ver = await cache.getCacheVersion();
      const cacheKey = `items:v${ver}:${status}:${priority}:${q}:${limit}:${offset}`;
      const cached = await cache.getCachedJson(cacheKey);
      if (cached) {
        res.setHeader("X-Cache", "HIT");
        return res.status(200).json(cached);
      }

      await db.migrateSchema();

      const conditions = [];
      const params = [];

      if (status) {
        params.push(status);
        conditions.push(`status = $${params.length}`);
      }
      if (priority) {
        params.push(priority);
        conditions.push(`priority = $${params.length}`);
      }
      if (q) {
        params.push(`%${q}%`);
        conditions.push(`name ILIKE $${params.length}`);
      }

      const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
      const countSql = `SELECT COUNT(*)::int AS total FROM items ${whereClause};`;
      const { rows: countRows } = await db.pool.query(countSql, params);
      const total = countRows[0].total;

      params.push(limit, offset);
      const listSql = `
        SELECT id, name, status, priority, created_at, updated_at
        FROM items
        ${whereClause}
        ORDER BY id DESC
        LIMIT $${params.length - 1} OFFSET $${params.length};
      `;
      const { rows: items } = await db.pool.query(listSql, params);

      const payload = { items, total, limit, offset };
      await cache.setCachedJson(cacheKey, payload);
      res.setHeader("X-Cache", "MISS");
      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  });

  // Create item
  router.post("/", async (req, res, next) => {
    try {
      const rawName = req.body && typeof req.body.name === "string" ? req.body.name : "";
      const name = rawName.trim();
      const status = typeof req.body?.status === "string" ? req.body.status.trim() : "todo";
      const priority = typeof req.body?.priority === "string" ? req.body.priority.trim() : "medium";

      if (!name) {
        return res.status(400).json({ error: "Task name is required." });
      }
      if (name.length > 120) {
        return res.status(400).json({ error: "Task name must be 120 characters or fewer." });
      }
      if (!VALID_STATUSES.has(status)) {
        return res.status(400).json({ error: "Invalid status value." });
      }
      if (!VALID_PRIORITIES.has(priority)) {
        return res.status(400).json({ error: "Invalid priority value." });
      }

      await db.migrateSchema();
      const { rows } = await db.pool.query(
        `INSERT INTO items (name, status, priority)
         VALUES ($1, $2, $3)
         RETURNING id, name, status, priority, created_at, updated_at;`,
        [name, status, priority]
      );
      await cache.bumpCacheVersion();
      res.status(201).json(rows[0]);
    } catch (err) {
      next(err);
    }
  });

  // Update item (name, status, priority)
  router.patch("/:id", async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: "Invalid item id." });
      }

      const updates = [];
      const params = [];

      if (req.body && req.body.name !== undefined) {
        if (typeof req.body.name !== "string" || !req.body.name.trim()) {
          return res.status(400).json({ error: "Task name cannot be empty." });
        }
        const trimmed = req.body.name.trim();
        if (trimmed.length > 120) {
          return res.status(400).json({ error: "Task name must be 120 characters or fewer." });
        }
        params.push(trimmed);
        updates.push(`name = $${params.length}`);
      }

      if (req.body && req.body.status !== undefined) {
        if (typeof req.body.status !== "string" || !VALID_STATUSES.has(req.body.status)) {
          return res.status(400).json({ error: "Invalid status value." });
        }
        params.push(req.body.status);
        updates.push(`status = $${params.length}`);
      }

      if (req.body && req.body.priority !== undefined) {
        if (typeof req.body.priority !== "string" || !VALID_PRIORITIES.has(req.body.priority)) {
          return res.status(400).json({ error: "Invalid priority value." });
        }
        params.push(req.body.priority);
        updates.push(`priority = $${params.length}`);
      }

      if (!updates.length) {
        return res.status(400).json({ error: "No valid fields provided for update." });
      }

      updates.push("updated_at = NOW()");
      params.push(id);

      await db.migrateSchema();
      const { rows } = await db.pool.query(
        `UPDATE items
         SET ${updates.join(", ")}
         WHERE id = $${params.length}
         RETURNING id, name, status, priority, created_at, updated_at;`,
        params
      );

      if (!rows.length) {
        return res.status(404).json({ error: "Item not found." });
      }

      await cache.bumpCacheVersion();
      res.status(200).json(rows[0]);
    } catch (err) {
      next(err);
    }
  });

  // Delete item
  router.delete("/:id", async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: "Invalid item id." });
      }

      await db.migrateSchema();
      const result = await db.pool.query("DELETE FROM items WHERE id = $1", [id]);
      if (result.rowCount === 0) {
        return res.status(404).json({ error: "Item not found." });
      }

      await cache.bumpCacheVersion();
      res.status(200).json({ message: "Item deleted" });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createItemsRouter };
