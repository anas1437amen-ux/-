// Database layer — Postgres (Supabase) in production, in-memory pg-mem
// only when DATABASE_URL is absent (local development / smoke tests).
// WARNING: the in-memory fallback keeps data only while the process runs.
// On Render's free tier the local uploads folder is likewise ephemeral:
// use Supabase Storage for durable files (see storage.js).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { newDb } from "pg-mem";

export const dbMode = process.env.DATABASE_URL ? "postgres" : "memory";

let pool;
if (process.env.DATABASE_URL) {
  pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl:
      process.env.DATABASE_SSL === "true"
        ? { rejectUnauthorized: false }
        : undefined,
    max: 10,
  });
} else {
  const mem = newDb();
  const { Pool } = mem.adapters.createPg();
  pool = new Pool();
}

export async function query(text, params = []) {
  return pool.query(text, params);
}

export async function initDb() {
  const schemaPath = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "schema.sql",
  );
  const schema = fs.readFileSync(schemaPath, "utf-8");
  await pool.query(schema);
}

export async function closeDb() {
  await pool.end();
}
