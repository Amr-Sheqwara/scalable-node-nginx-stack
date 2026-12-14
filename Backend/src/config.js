module.exports = {
  port: Number(process.env.PORT) || 3001,
  databaseUrl: process.env.DATABASE_URL || "",
  redisUrl: process.env.REDIS_URL || "",
  corsOrigin: process.env.CORS_ORIGIN || "",
  pgPoolMax: Number(process.env.PG_POOL_MAX) || 10,
  cacheTtlSeconds: 30
};
