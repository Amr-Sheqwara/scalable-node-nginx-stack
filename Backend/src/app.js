const os = require("os");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const config = require("./config");
const { createItemsRouter } = require("./routes/items");

function createApp({ db, cache, rateLimiter }) {
  const app = express();
  app.set("trust proxy", 1);

  // Security & parsing middleware
  app.use(helmet());
  if (config.corsOrigin) {
    app.use(cors({ origin: config.corsOrigin.split(",").map((o) => o.trim()) }));
  }
  app.use(express.json({ limit: "16kb" }));

  // Instance header + structured request log
  app.use((req, res, next) => {
    const start = Date.now();
    res.setHeader("X-Instance-Id", os.hostname());
    res.on("finish", () => {
      if (process.env.NODE_ENV !== "test") {
        console.log(
          JSON.stringify({
            level: "info",
            method: req.method,
            path: req.originalUrl,
            status: res.statusCode,
            ms: Date.now() - start,
            instance: os.hostname()
          })
        );
      }
    });
    next();
  });

  if (rateLimiter) {
    app.use("/api/items", rateLimiter);
  }

  async function handleHealth(_req, res) {
    const [database, redisStatus] = await Promise.all([
      db.pingDatabase(),
      cache.pingRedis()
    ]);
    const healthy = database === "connected";
    res.status(healthy ? 200 : 503).json({
      status: healthy ? "ok" : "degraded",
      instance: os.hostname(),
      database,
      redis: redisStatus,
      timestamp: new Date().toISOString()
    });
  }

  app.get("/app/health", handleHealth);
  app.get("/api/health", handleHealth);
  app.use("/api/items", createItemsRouter({ db, cache }));

  // Centralized error handler
  app.use((err, _req, res, _next) => {
    if (err.type === "entity.parse.failed") {
      return res.status(400).json({ error: "Invalid JSON payload." });
    }
    if (process.env.NODE_ENV !== "test") {
      console.error(JSON.stringify({ level: "error", msg: "unhandled_error", error: err.message }));
    }
    res.status(500).json({ error: "Internal server error." });
  });

  return app;
}

module.exports = { createApp };
