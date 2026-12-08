import { createDatabase } from "@curveball/db";
import { config } from "./config.mjs";
import { databaseSsl } from "./databaseSsl.mjs";
import { captureBackendException } from "./instrument.mjs";

const database = createDatabase({
  connectionString: config.databaseUrl,
  max: Number(process.env.SOCIAL_DB_POOL_SIZE || 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  ssl: databaseSsl(),
});

database.pool.on("error", (error) => {
  const connectionError = Object.assign(new Error(error.message), {
    name: error.name,
    stack: error.stack,
    code: error.code,
  });
  captureBackendException(connectionError, "database");
  console.error("Database pool connection error", connectionError);
});

export const { db, pool, transaction } = database;
