const { Pool } = require("pg");
const config = require("./config");

const pool = config.databaseUrl
  ? new Pool({
      connectionString: config.databaseUrl,
      max: config.pgPoolMax,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000
    })
  : null;

if (pool) {
  pool.on("error", (err) => {
    console.error(JSON.stringify({ level: "error", msg: "pg_pool_error", error: err.message }));
  });
}

let migrated = false;

async function migrateSchema() {
  if (!pool) {
    throw new Error("DATABASE_URL is not configured");
  }
  if (migrated) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS items (
      id SERIAL PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'todo',
      priority VARCHAR(10) NOT NULL DEFAULT 'medium',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Idempotent upgrades for existing volumes created before Phase 3
  await pool.query(`
    ALTER TABLE items
      ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'todo',
      ADD COLUMN IF NOT EXISTS priority VARCHAR(10) NOT NULL DEFAULT 'medium',
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
  `);

  migrated = true;
}

async function initDatabase(retries = 5, delayMs = 2000) {
  if (!pool) {
    console.warn(JSON.stringify({ level: "warn", msg: "db_not_configured" }));
    return;
  }

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await migrateSchema();
      console.log(JSON.stringify({ level: "info", msg: "postgres_ready" }));
      return;
    } catch (err) {
      console.warn(
        JSON.stringify({
          level: "warn",
          msg: "postgres_retry",
          attempt,
          retries,
          error: err.message
        })
      );
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
}

async function pingDatabase() {
  if (!pool) return "not_configured";
  try {
    await pool.query("SELECT 1");
    return "connected";
  } catch (_err) {
    return "disconnected";
  }
}

async function closeDatabase() {
  if (pool) {
    await pool.end().catch(() => {});
  }
}

module.exports = {
  pool,
  migrateSchema,
  initDatabase,
  pingDatabase,
  closeDatabase
};
