// File storage — Supabase Storage when configured, local disk otherwise.
// Files are NEVER served by a public URL: downloads go through
// GET /api/files/:key?token=... which checks ownership first (see index.js).
//
// Supabase (durable — use this on Render): set SUPABASE_URL,
// SUPABASE_SERVICE_KEY and create a bucket named by SUPABASE_BUCKET
// (default "alam-files"). The bucket may stay private: the server
// downloads with the service key and streams the file to the owner.
// Local disk (fallback): files live in ./uploads and are LOST when a
// Render free service restarts or sleeps — fine for testing only.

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

export async function putFile(key, bytes, mime) {
  const sb = supabaseClient();
  if (sb) {
    const { error } = await sb.storage.from(BUCKET).upload(key, bytes, {
      contentType: mime,
      upsert: false,
    });
    if (error) throw new Error(`تعذّر حفظ الملف: ${error.message}`);
    return;
  }
  const filePath = path.join(UPLOADS_DIR, key);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, bytes);
}

export async function getFile(key) {
  const sb = supabaseClient();
  if (sb) {
    const { data, error } = await sb.storage.from(BUCKET).download(key);
    if (error || !data) throw new Error("الملف غير موجود");
    const bytes = Buffer.from(await data.arrayBuffer());
    return { bytes, mime: data.type || "application/octet-stream" };
  }
  const filePath = path.join(UPLOADS_DIR, key);
  try {
    const bytes = await fs.readFile(filePath);
    return { bytes, mime: "application/octet-stream" };
  } catch {
    throw new Error("الملف غير موجود");
  }
}
