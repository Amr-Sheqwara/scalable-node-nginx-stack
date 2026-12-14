const { createClient } = require("redis");
const config = require("./config");

const CACHE_VERSION_KEY = "items:version";

const client = config.redisUrl ? createClient({ url: config.redisUrl }) : null;
let ready = false;

if (client) {
  client.on("ready", () => {
    ready = true;
    console.log(JSON.stringify({ level: "info", msg: "redis_ready" }));
  });
  client.on("end", () => {
    ready = false;
  });
  client.on("error", (err) => {
    ready = false;
    console.error(JSON.stringify({ level: "error", msg: "redis_error", error: err.message }));
  });
}

async function initRedis() {
  if (!client) return;
  try {
    await client.connect();
  } catch (err) {
    console.warn(JSON.stringify({ level: "warn", msg: "redis_connect_failed", error: err.message }));
  }
}

async function getCacheVersion() {
  if (!client || !ready) return "0";
  try {
    const v = await client.get(CACHE_VERSION_KEY);
    return v || "1";
  } catch (_err) {
    return "0";
  }
}

async function bumpCacheVersion() {
  if (!client || !ready) return;
  try {
    await client.incr(CACHE_VERSION_KEY);
  } catch (err) {
    console.warn(JSON.stringify({ level: "warn", msg: "cache_bump_failed", error: err.message }));
  }
}

async function getCachedJson(key) {
  if (!client || !ready) return null;
  try {
    const raw = await client.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch (_err) {
    return null;
  }
}

async function setCachedJson(key, value, ttlSec = config.cacheTtlSeconds) {
  if (!client || !ready) return;
  try {
    await client.set(key, JSON.stringify(value), { EX: ttlSec });
  } catch (_err) {
    // Non-fatal cache write failure
  }
}

async function pingRedis() {
  if (!client) return "not_configured";
  if (!ready) return "disconnected";
  try {
    await client.ping();
    return "connected";
  } catch (_err) {
    return "disconnected";
  }
}

async function closeRedis() {
  if (client && client.isOpen) {
    await client.quit().catch(() => {});
  }
}

module.exports = {
  client,
  isReady: () => ready,
  initRedis,
  getCacheVersion,
  bumpCacheVersion,
  getCachedJson,
  setCachedJson,
  pingRedis,
  closeRedis
};
