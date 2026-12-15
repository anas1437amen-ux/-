// File storage — Supabase Storage when configured, local disk otherwise.
// Files are NEVER served by a public URL: downloads go through
// GET /api/files/:key?token=... which checks ownership first (see index.js).
//
// Supabase (durable — use this on Render): set SUPABASE_URL and
// SUPABASE_SERVICE_KEY. The bucket named by SUPABASE_BUCKET (default
// "alam-files") is created automatically on first use if missing (the
// service key may create buckets); it stays private — the server
// downloads with the service key and streams the file to the owner.
// If Supabase storage still fails, files fall back to local disk so the
// feature keeps working; local files are LOST when a Render free service
// restarts or sleeps, so that path is a safety net, not durable storage.

import fs from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const BUCKET = process.env.SUPABASE_BUCKET || "alam-files";
const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(process.cwd(), "uploads");

let supabase = null;
function supabaseClient() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) return null;
  supabase ??= createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
  return supabase;
}

export function storageMode() {
  return supabaseClient() ? "supabase" : "local";
}

let bucketReady = null;
function ensureBucket(sb) {
  bucketReady ??= (async () => {
    const { data: buckets, error: listError } = await sb.storage.listBuckets();
    if (listError) throw listError;
    if (buckets?.some((b) => b.name === BUCKET || b.id === BUCKET)) return;
    const { error: createError } = await sb.storage.createBucket(BUCKET, { public: false });
    // Another instance may have created it first; that is fine.
    if (createError && !/already exists/i.test(createError.message)) throw createError;
    console.log(`[storage] created Supabase bucket "${BUCKET}"`);
  })().catch((err) => {
    bucketReady = null; // allow a later retry
    throw err;
  });
  return bucketReady;
}

async function putLocal(key, bytes) {
  const filePath = path.join(UPLOADS_DIR, key);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, bytes);
}

export async function putFile(key, bytes, mime) {
  const sb = supabaseClient();
  if (sb) {
    try {
      await ensureBucket(sb);
      const { error } = await sb.storage.from(BUCKET).upload(key, bytes, {
        contentType: mime,
        upsert: true,
      });
      if (error) throw error;
      return;
    } catch (err) {
      console.error(`[storage] Supabase save failed, using local disk: ${err.message}`);
    }
  }
  await putLocal(key, bytes);
}

export async function getFile(key) {
  const sb = supabaseClient();
  if (sb) {
    const { data, error } = await sb.storage.from(BUCKET).download(key);
    if (!error && data) {
      const bytes = Buffer.from(await data.arrayBuffer());
      return { bytes, mime: data.type || "application/octet-stream" };
    }
  }
  const filePath = path.join(UPLOADS_DIR, key);
  try {
    const bytes = await fs.readFile(filePath);
    return { bytes, mime: "application/octet-stream" };
  } catch {
    throw new Error("الملف غير موجود");
  }
}
