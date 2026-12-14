const rateLimit = require("express-rate-limit");
const { RedisStore } = require("rate-limit-redis");
const config = require("./src/config");
const db = require("./src/db");
const cache = require("./src/redis");
const { createApp } = require("./src/app");

let server;

async function start() {
  await Promise.all([cache.initRedis(), db.initDatabase()]);

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100,
    standardHeaders: true,
    legacyHeaders: false,
    passOnStoreError: true,
    store:
      cache.client && cache.isReady()
        ? new RedisStore({
            sendCommand: (...args) => cache.client.sendCommand(args)
          })
        : undefined,
    message: { error: "Too many requests, please try again later." }
  });

  const app = createApp({ db, cache, rateLimiter: apiLimiter });

  server = app.listen(config.port, "0.0.0.0", () => {
    console.log(
      JSON.stringify({
        level: "info",
        msg: "server_started",
        port: config.port
      })
    );
  });
}

start().catch((err) => {
  console.error(JSON.stringify({ level: "error", msg: "startup_failed", error: err.message }));
  process.exit(1);
});

function shutdown(signal) {
  console.log(JSON.stringify({ level: "info", msg: "shutdown_signal", signal }));
  const closeServer = server ? (cb) => server.close(cb) : (cb) => cb();
  closeServer(async () => {
    await cache.closeRedis();
    await db.closeDatabase();
    process.exit(0);
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
