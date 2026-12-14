// «عالم الرقمية» — standalone HTTP server (Node + Express).
// Serves the built React client from ./dist and exposes:
//   GET  /api/health          -> { ok, db, ai, email, storage }
//   POST /api/actions         -> { action, args } -> { result } | { error }
//   GET  /api/files/:key      -> file download, ownership-checked
// Everything else (GET, non-API) falls through to the SPA index.html.

import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { query, initDb, dbMode } from "./db.js";
import { Actions, decodeFileKey } from "./actions.js";
import { getFile, storageMode } from "./storage.js";
import { aiConfigured } from "./ai.js";
import { emailConfigured } from "./email.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const app = express();
app.use(express.json({ limit: "8mb" }));

// ---------- health ----------

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    app: "alam-raqamia",
    db: dbMode,
    ai: aiConfigured(),
    email: emailConfigured(),
    storage: storageMode(),
  });
});

// ---------- RPC: one endpoint for every client action ----------

app.post("/api/actions", async (req, res) => {
  const { action, args } = req.body ?? {};
  const fn = typeof action === "string" ? Actions[action] : undefined;
  if (!fn) return res.status(400).json({ error: "إجراء غير معروف" });
  try {
    const result = await fn(args ?? {});
    res.json({ result });
  } catch (e) {
    const message = e instanceof Error ? e.message : "خطأ غير معروف";
    // Client-facing errors are already Arabic; unexpected ones are logged
    // server-side and replaced with a generic message (no stack leaks).
    if (!/[\u0600-\u06FF]/.test(message)) {
      console.error(`[action ${action}]`, e);
      return res.status(400).json({ error: "حدث خطأ — حاول مرة أخرى" });
    }
    res.status(400).json({ error: message });
  }
});

// ---------- file downloads (ownership-checked) ----------

app.get("/api/files/:key", async (req, res) => {
  try {
    const token = req.query.token;
    if (typeof token !== "string" || !token) return res.status(404).send("not found");
    const { rows: sessions } = await query(
      "SELECT s.user_id, u.verified FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = $1 AND s.expires_at > $2 LIMIT 1",
      [token, Date.now()],
    );
    const session = sessions[0];
    if (!session || session.verified !== true) return res.status(404).send("not found");
    const userId = session.user_id;
    const key = decodeFileKey(req.params.key);

    // Who may download this key? DM sender/recipient, room member, or the
    // creation's owner. Anything else (including unknown keys) is a 404.
    let allowed = false;
    let mime = "application/octet-stream";
    const dm = await query(
      "SELECT file_mime FROM dm_messages WHERE file_blob_key = $1 AND (sender_id = $2 OR recipient_id = $2) LIMIT 1",
      [key, userId],
    );
    if (dm.rows[0]) {
      allowed = true;
      mime = dm.rows[0].file_mime || mime;
    }
    if (!allowed) {
      const rm = await query(
        `SELECT rm.file_mime FROM room_messages rm
         JOIN room_members m ON m.room_id = rm.room_id AND m.user_id = $2
         WHERE rm.file_blob_key = $1 LIMIT 1`,
        [key, userId],
      );
      if (rm.rows[0]) {
        allowed = true;
        mime = rm.rows[0].file_mime || mime;
      }
    }
    if (!allowed) {
      const cr = await query(
        "SELECT id FROM creations WHERE image_blob_key = $1 AND user_id = $2 LIMIT 1",
        [key, userId],
      );
      if (cr.rows[0]) {
        allowed = true;
        mime = "image/png";
      }
    }
    if (!allowed) {
      // Image generated inside the owner's own AI chat thread.
      const am = await query(
        `SELECT m.id FROM ai_messages m
         JOIN ai_threads t ON t.id = m.thread_id AND t.user_id = $2
         WHERE m.image_blob_key = $1 LIMIT 1`,
        [key, userId],
      );
      if (am.rows[0]) {
        allowed = true;
        mime = "image/png";
      }
    }
    if (!allowed) return res.status(404).send("not found");

    const { bytes } = await getFile(key);
    res.setHeader("Content-Type", mime);
    res.setHeader("Content-Length", bytes.length);
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.end(bytes);
  } catch (e) {
    console.error("[file download]", e);
    res.status(404).send("not found");
  }
});

// ---------- static client (built by `npm run build`) ----------

const distDir = path.join(__dirname, "..", "dist");
app.use(express.static(distDir, { maxAge: "1h", index: false }));
app.get(/^(?!\/api\/).*/, (_req, res) => {
  res.sendFile(path.join(distDir, "index.html"), (err) => {
    if (err) {
      res
        .status(503)
        .send("الواجهة غير مبنية بعد — شغّل `npm run build` ثم أعد تشغيل الخادم.");
    }
  });
});

// ---------- boot ----------

await initDb();
app.listen(PORT, () => {
  console.log(`[alam-raqamia] listening on :${PORT} (db=${dbMode}, ai=${aiConfigured()}, email=${emailConfigured()}, storage=${storageMode()})`);
});
