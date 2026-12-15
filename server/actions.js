// Actions — standalone port of the Muse platform's server/src/actions.ts.
// Same behaviour, same Arabic messages, same limits:
//  - email registration + 6-digit code (10 min, 5 attempts, 1/min resend)
//  - login lockout: 8 wrong passwords -> 15 min lock
//  - 12-hour sessions, owner-only admin, member data isolated by user id
//  - voice calls: internal WebRTC signalling only, no external STUN server
// Differences from the original (all deliberate):
//  - ctx.db -> Postgres (pg); ctx.inference -> Gemini; ctx.tool.generate_media
//    -> Gemini image model; ctx.blobs -> storage.js (Supabase or local disk)
//  - verification codes are EMAILED via Resend and NEVER returned in a
//    response, except when ALLOW_DEV_CODE=true (local dev/testing only).

import { query } from "./db.js";
import { hashSecret, verifySecret, randomHex, newVerifyCode } from "./secrets.js";
import { sendVerificationEmail } from "./email.js";
import { completeJson, generateImage } from "./ai.js";
import { putFile } from "./storage.js";
import { detectImageRequest } from "./intent.js";

const SESSION_MS = 12 * 60 * 60 * 1000;
// Guest sessions last 30 days so a visitor's chats/sites survive return
// visits on the same device without any registration.
const GUEST_SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const GUEST_EMAIL_DOMAIN = "guest.alam-raqamia.local";
const CODE_MS = 10 * 60 * 1000;
const CODE_COOLDOWN_MS = 60 * 1000;
const LOGIN_MAX_FAILURES = 8;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
const OWNER_EMAIL = (process.env.OWNER_EMAIL || "anas1437amen@gmail.com").toLowerCase();
const ALLOW_DEV_CODE = process.env.ALLOW_DEV_CODE === "true";

// ---------- small helpers ----------

const iso = (v) => (v instanceof Date ? v.toISOString() : v == null ? null : new Date(v).toISOString());
const num = (v) => (v == null ? null : Number(v));
const bool = (v) => v === true || v === 1 || v === "t";

function need(cond, msg) {
  if (!cond) throw new Error(msg);
}
function isEmail(v) {
  return typeof v === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}
function str(v, min, max) {
  return typeof v === "string" && v.trim().length >= min && v.trim().length <= max;
}
function int(v) {
  return Number.isInteger(v);
}

function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email, is_admin: bool(u.is_admin), is_guest: bool(u.is_guest) };
}

async function issueSession(userId, ttlMs = SESSION_MS) {
  const token = randomHex(32);
  await query("INSERT INTO sessions (token, user_id, expires_at) VALUES ($1,$2,$3)", [
    token,
    userId,
    Date.now() + ttlMs,
  ]);
  return token;
}

async function requireUser(token) {
  need(typeof token === "string" && token.length > 0, "انتهت الجلسة — سجّل الدخول من جديد");
  const { rows } = await query(
    `SELECT s.token AS session_token, s.expires_at AS session_expires,
            u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = $1 LIMIT 1`,
    [token],
  );
  const row = rows[0];
  if (!row || num(row.session_expires) < Date.now() || !bool(row.verified)) {
    if (row && num(row.session_expires) < Date.now()) {
      await query("DELETE FROM sessions WHERE token = $1", [token]).catch(() => {});
    }
    throw new Error("انتهت الجلسة — سجّل الدخول من جديد");
  }
  return row;
}

async function requireAdmin(token) {
  const user = await requireUser(token);
  if (!bool(user.is_admin)) throw new Error("هذه اللوحة للإدارة فقط");
  return user;
}

async function notify(userId, kind, title, body) {
  await query("INSERT INTO notifications (user_id, kind, title, body) VALUES ($1,$2,$3,$4)", [
    userId,
    kind,
    title,
    body,
  ]);
}

function codeOnCooldown(user) {
  if (!user.verify_expires_at) return false;
  const issuedAt = num(user.verify_expires_at) - CODE_MS;
  return Date.now() < issuedAt + CODE_COOLDOWN_MS;
}

async function issueCode(user) {
  const code = newVerifyCode();
  const codeHash = hashSecret(code);
  await query(
    "UPDATE users SET verify_code_hash = $1, verify_expires_at = $2, verify_attempts = 0 WHERE id = $3",
    [codeHash, Date.now() + CODE_MS, user.id],
  );
  return code;
}

// Sends the code by email. Returns { sent, devCode } — devCode is only
// ever set when ALLOW_DEV_CODE=true (local testing); in production the
// code travels by email and nothing else.
async function deliverCode(user, code) {
  if (ALLOW_DEV_CODE) return { sent: true, devCode: code };
  try {
    await sendVerificationEmail(user.email, code);
    return { sent: true, devCode: null };
  } catch (e) {
    return { sent: false, devCode: null, error: e.message };
  }
}

function authFail(error, extra = {}) {
  return { ok: false, error, token: null, user: null, needsVerification: false, devCode: null, ...extra };
}

function fileUrl(key, token) {
  return `/api/files/${Buffer.from(key, "utf-8").toString("base64url")}?token=${encodeURIComponent(token)}`;
}

function decodeFileKey(encoded) {
  return Buffer.from(encoded, "base64url").toString("utf-8");
}

async function storeUpload(prefix, userId, file) {
  const bytes = Buffer.from(file.dataBase64, "base64");
  if (bytes.byteLength > 4_500_000) throw new Error("حجم الملف أكبر من الحد المسموح (4.5MB)");
  const key = `${prefix}/${userId}/${Date.now()}-${randomHex(6)}`;
  await putFile(key, bytes, file.mime);
  return { key, size: bytes.byteLength };
}

// ---------- AI structured-output schemas (Gemini responseSchema format) ----------

const aiChatSchema = {
  type: "OBJECT",
  properties: {
    action: { type: "STRING", enum: ["reply", "create_site", "update_site", "generate_image"] },
    reply: { type: "STRING" },
    site_name: { type: "STRING", nullable: true },
    site_kind: { type: "STRING", enum: ["store", "blog", "business", "personal", "other"], nullable: true },
    site_description: { type: "STRING", nullable: true },
    site_html: { type: "STRING", nullable: true },
    image_prompt: { type: "STRING", nullable: true },
    image_orientation: { type: "STRING", enum: ["square", "landscape", "portrait"], nullable: true },
  },
  required: ["action", "reply"],
};

// In-chat image generation (owner request 2026-12-14: whatever the user
// asks for in chat is done right there — «اذا اي واحد يطلب يعمل له صورة،
// الذكاء الاصطناعي يعمل له»). Reuses the studio's Gemini image model and
// storage path, and records a creations row so the image also appears in
// the studio and passes the file-download ownership check.
async function generateChatImage(user, prompt, orientation) {
  const media = await generateImage(prompt.slice(0, 1000), orientation);
  const key = `images/${user.id}/${Date.now()}-${randomHex(6)}.png`;
  await putFile(key, Buffer.from(media.base64, "base64"), media.mime);
  await query(
    "INSERT INTO creations (user_id, kind, title, prompt, image_blob_key, image_url) VALUES ($1,'image',$2,$3,$4,$5)",
    [user.id, prompt.slice(0, 60), prompt.slice(0, 1000), key, null],
  );
  return key;
}

// Honest Arabic failure text for the chat reply — never pretend an image
// was made when generation failed (quota, key, model, timeout).
function imageFailureReply(e) {
  console.error("[image] generation failed:", e?.message ?? e);
  const msg = e instanceof Error ? e.message : "";
  if (/429|quota|RESOURCE_EXHAUSTED|rate.?limit/i.test(msg)) {
    return "حاولت أولّد لك الصورة الآن لكن حصة توليد الصور المجانية انتهت مؤقتاً — جرّب بعد قليل وستعمل إن شاء الله.";
  }
  if (/[\u0600-\u06FF]/.test(msg) && !/GEMINI_API_KEY|متغيرات بيئة/.test(msg)) {
    return `حاولت أولّد لك الصورة لكن تعذّر ذلك الآن: ${msg} — جرّب مرة أخرى بعد قليل.`;
  }
  return "حاولت أولّد لك الصورة لكن تعذّر ذلك الآن بسبب عطل مؤقت في خدمة توليد الصور — جرّب مرة أخرى بعد قليل.";
}

// ---------- actions ----------

export const Actions = {
  // Guest entry (owner request 2026-12-14: «الموقع من غير تسجيل دخول»).
  // Any visitor lands straight in the platform: if they already hold a
  // valid session (guest or registered, incl. the owner) it is returned
  // unchanged; otherwise a lightweight guest account is created for them —
  // verified so every member feature works, never admin, with an
  // unguessable random password and a synthetic non-deliverable email.
  // The token is stored on the device, so their chats/sites persist across
  // visits. Owner admin stays behind the real owner login (requireAdmin).
  guestEntry: async (args) => {
    if (typeof args.token === "string" && args.token.length > 0) {
      try {
        const existing = await requireUser(args.token);
        return { ok: true, error: null, token: args.token, user: publicUser(existing) };
      } catch {
        /* stale/expired token — fall through and mint a fresh guest */
      }
    }
    const email = `guest-${randomHex(8)}@${GUEST_EMAIL_DOMAIN}`;
    const inserted = await query(
      "INSERT INTO users (name, email, password_hash, password_salt, verified, is_admin, is_guest) VALUES ($1,$2,$3,$4,TRUE,FALSE,TRUE) RETURNING *",
      ["زائر", email, hashSecret(randomHex(32)), "scrypt"],
    );
    const user = inserted.rows[0];
    const token = await issueSession(user.id, GUEST_SESSION_MS);
    return { ok: true, error: null, token, user: publicUser(user) };
  },

  register: async (args) => {
    need(str(args.name, 2, 60), "الاسم قصير جداً");
    need(isEmail(args.email), "البريد غير صحيح");
    need(!args.email.trim().toLowerCase().endsWith(`@${GUEST_EMAIL_DOMAIN}`), "البريد غير صحيح");
    need(str(args.password, 8, 100), "كلمة المرور 8 أحرف على الأقل");
    const email = args.email.trim().toLowerCase();
    const { rows } = await query("SELECT * FROM users WHERE email = $1 LIMIT 1", [email]);
    const found = rows[0];
    if (found) {
      if (bool(found.verified)) {
        return authFail("هذا البريد مسجّل من قبل — سجّل الدخول بدلاً من ذلك");
      }
      if (codeOnCooldown(found)) {
        return authFail(
          "الحساب موجود لكنه غير مفعّل — استخدم رمز التفعيل الذي أُرسل إلى بريدك قبل قليل، فهو ما زال صالحاً",
          { needsVerification: true, user: publicUser(found) },
        );
      }
      const code = await issueCode(found);
      const d = await deliverCode(found, code);
      if (!d.sent) {
        return authFail(`تعذّر إرسال رمز التفعيل: ${d.error} — حاول إعادة الإرسال بعد دقيقة`, {
          needsVerification: true,
          user: publicUser(found),
        });
      }
      return authFail("الحساب موجود لكنه غير مفعّل — أرسلنا رمز تفعيل جديد إلى بريدك", {
        needsVerification: true,
        devCode: d.devCode,
        user: publicUser(found),
      });
    }
    const passwordHash = hashSecret(args.password);
    const inserted = await query(
      "INSERT INTO users (name, email, password_hash, password_salt, verified, is_admin) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
      [args.name.trim(), email, passwordHash, "scrypt", false, email === OWNER_EMAIL],
    );
    const user = inserted.rows[0];
    const code = await issueCode(user);
    const d = await deliverCode(user, code);
    if (!d.sent) {
      return {
        ok: true,
        error: `أُنشئ الحساب لكن تعذّر إرسال رمز التفعيل: ${d.error} — اضغط «إعادة إرسال الرمز»`,
        token: null,
        user: publicUser(user),
        needsVerification: true,
        devCode: null,
      };
    }
    return { ok: true, error: null, token: null, user: publicUser(user), needsVerification: true, devCode: d.devCode };
  },

  verifyEmail: async (args) => {
    need(isEmail(args.email), "البريد غير صحيح");
    need(typeof args.code === "string" && /^\d{6}$/.test(args.code.trim()), "الرمز 6 أرقام");
    const email = args.email.trim().toLowerCase();
    const { rows } = await query("SELECT * FROM users WHERE email = $1 LIMIT 1", [email]);
    const user = rows[0];
    if (!user) return authFail("لا يوجد حساب بهذا البريد");
    if (bool(user.verified)) return authFail("هذا الحساب مفعّل من قبل — سجّل الدخول");
    if (!user.verify_code_hash || !user.verify_expires_at) {
      return authFail("لا يوجد رمز تفعيل صالح — اطلب رمزاً جديداً");
    }
    if (num(user.verify_expires_at) < Date.now()) {
      return authFail("انتهت صلاحية الرمز (10 دقائق) — اطلب رمزاً جديداً");
    }
    if (user.verify_attempts >= 5) {
      return authFail("تخطيت عدد المحاولات المسموح — اطلب رمزاً جديداً");
    }
    if (!verifySecret(args.code.trim(), user.verify_code_hash)) {
      await query("UPDATE users SET verify_attempts = $1 WHERE id = $2", [user.verify_attempts + 1, user.id]);
      return authFail("الرمز غير صحيح — تحقق وحاول مرة أخرى");
    }
    const isOwner = user.email === OWNER_EMAIL;
    await query(
      "UPDATE users SET verified = TRUE, verify_code_hash = NULL, verify_expires_at = NULL, verify_attempts = 0, is_admin = $1 WHERE id = $2",
      [isOwner ? true : bool(user.is_admin), user.id],
    );
    const token = await issueSession(user.id);
    return {
      ok: true,
      error: null,
      token,
      user: publicUser({ ...user, verified: true, is_admin: isOwner ? true : user.is_admin }),
      needsVerification: false,
      devCode: null,
    };
  },

  resendCode: async (args) => {
    need(isEmail(args.email), "البريد غير صحيح");
    const email = args.email.trim().toLowerCase();
    const { rows } = await query("SELECT * FROM users WHERE email = $1 LIMIT 1", [email]);
    const user = rows[0];
    if (!user) return authFail("لا يوجد حساب بهذا البريد");
    if (bool(user.verified)) return authFail("هذا الحساب مفعّل من قبل — سجّل الدخول");
    if (codeOnCooldown(user)) {
      return authFail("أرسلنا رمزاً قبل قليل وما زال صالحاً — انتظر دقيقة ثم اطلب رمزاً جديداً");
    }
    const code = await issueCode(user);
    const d = await deliverCode(user, code);
    if (!d.sent) return authFail(`تعذّر إرسال رمز التفعيل: ${d.error}`);
    return { ok: true, error: null, token: null, user: publicUser(user), needsVerification: true, devCode: d.devCode };
  },

  login: async (args) => {
    need(isEmail(args.email), "البريد غير صحيح");
    need(typeof args.password === "string" && args.password.length >= 1, "أدخل كلمة المرور");
    const email = args.email.trim().toLowerCase();
    const { rows } = await query("SELECT * FROM users WHERE email = $1 LIMIT 1", [email]);
    const user = rows[0];
    if (!user) return authFail("بيانات الدخول غير صحيحة");
    if (user.login_locked_until != null && num(user.login_locked_until) > Date.now()) {
      const minutes = Math.max(1, Math.ceil((num(user.login_locked_until) - Date.now()) / 60000));
      return authFail(`توقّف الدخول مؤقتاً لهذا الحساب بسبب محاولات خاطئة متكررة — حاول بعد ${minutes} دقيقة`);
    }
    if (!verifySecret(args.password, user.password_hash)) {
      const failures = user.failed_logins + 1;
      const locking = failures >= LOGIN_MAX_FAILURES;
      await query("UPDATE users SET failed_logins = $1, login_locked_until = $2 WHERE id = $3", [
        locking ? 0 : failures,
        locking ? Date.now() + LOGIN_LOCK_MS : null,
        user.id,
      ]);
      return authFail(
        locking
          ? "توقّف الدخول مؤقتاً لهذا الحساب بسبب محاولات خاطئة متكررة — حاول بعد 15 دقيقة"
          : "بيانات الدخول غير صحيحة",
      );
    }
    if (user.failed_logins !== 0 || user.login_locked_until != null) {
      await query("UPDATE users SET failed_logins = 0, login_locked_until = NULL WHERE id = $1", [user.id]);
    }
    if (!bool(user.verified)) {
      if (codeOnCooldown(user)) {
        return authFail(
          "حسابك غير مفعّل بعد — استخدم رمز التفعيل الذي أُرسل إلى بريدك قبل قليل، فهو ما زال صالحاً",
          { needsVerification: true, user: publicUser(user) },
        );
      }
      const code = await issueCode(user);
      const d = await deliverCode(user, code);
      if (!d.sent) {
        return authFail(`حسابك غير مفعّل بعد — تعذّر إرسال رمز التفعيل: ${d.error}`, {
          needsVerification: true,
          user: publicUser(user),
        });
      }
      return authFail("حسابك غير مفعّل بعد — أدخل رمز التفعيل الذي أُرسل إلى بريدك لإكمال التسجيل", {
        needsVerification: true,
        devCode: d.devCode,
        user: publicUser(user),
      });
    }
    let effective = user;
    if (user.email === OWNER_EMAIL && !bool(user.is_admin)) {
      await query("UPDATE users SET is_admin = TRUE WHERE id = $1", [user.id]);
      effective = { ...user, is_admin: true };
    }
    const token = await issueSession(user.id);
    return { ok: true, error: null, token, user: publicUser(effective), needsVerification: false, devCode: null };
  },

  logout: async (args) => {
    await query("DELETE FROM sessions WHERE token = $1", [args.token]);
    return { ok: true };
  },

  me: async (args) => {
    try {
      const user = await requireUser(args.token);
      return { user: publicUser(user) };
    } catch {
      return { user: null };
    }
  },

  // ---------- AI chat ----------

  listThreads: async (args) => {
    const user = await requireUser(args.token);
    const { rows } = await query(
      "SELECT * FROM ai_threads WHERE user_id = $1 ORDER BY id DESC LIMIT 50",
      [user.id],
    );
    return { threads: rows.map((t) => ({ id: t.id, title: t.title, created_at: iso(t.created_at) })) };
  },

  createThread: async (args) => {
    const user = await requireUser(args.token);
    const { rows } = await query(
      "INSERT INTO ai_threads (user_id, title) VALUES ($1, $2) RETURNING id",
      [user.id, "محادثة جديدة"],
    );
    return { id: rows[0].id };
  },

  getThread: async (args) => {
    const user = await requireUser(args.token);
    need(int(args.threadId), "المحادثة غير موجودة");
    const { rows: threads } = await query(
      "SELECT * FROM ai_threads WHERE id = $1 AND user_id = $2 LIMIT 1",
      [args.threadId, user.id],
    );
    const thread = threads[0];
    if (!thread) throw new Error("المحادثة غير موجودة");
    const { rows } = await query(
      "SELECT * FROM ai_messages WHERE thread_id = $1 ORDER BY id ASC LIMIT 200",
      [args.threadId],
    );
    let site = null;
    if (thread.site_id != null) {
      const s = await query(
        "SELECT id, name FROM user_sites WHERE id = $1 AND user_id = $2 LIMIT 1",
        [thread.site_id, user.id],
      );
      site = s.rows[0] ? { id: s.rows[0].id, name: s.rows[0].name } : null;
    }
    return {
      messages: rows.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        image_url: m.image_blob_key ? fileUrl(m.image_blob_key, args.token) : null,
        created_at: iso(m.created_at),
      })),
      site,
    };
  },

  sendAiMessage: async (args) => {
    const user = await requireUser(args.token);
    need(int(args.threadId), "المحادثة غير موجودة");
    need(str(args.content, 1, 4000), "الرسالة فارغة أو طويلة جداً");
    const content = args.content.trim();
    const { rows: threads } = await query(
      "SELECT * FROM ai_threads WHERE id = $1 AND user_id = $2 LIMIT 1",
      [args.threadId, user.id],
    );
    const thread = threads[0];
    if (!thread) throw new Error("المحادثة غير موجودة");
    let linkedSite = null;
    if (thread.site_id != null) {
      const s = await query("SELECT * FROM user_sites WHERE id = $1 AND user_id = $2 LIMIT 1", [
        thread.site_id,
        user.id,
      ]);
      linkedSite = s.rows[0] ?? null;
    }
    const { rows: history } = await query(
      "SELECT * FROM ai_messages WHERE thread_id = $1 ORDER BY id DESC LIMIT 20",
      [args.threadId],
    );
    history.reverse();
    await query("INSERT INTO ai_messages (thread_id, role, content) VALUES ($1, 'user', $2)", [
      args.threadId,
      content,
    ]);
    if (thread.title === "محادثة جديدة") {
      await query("UPDATE ai_threads SET title = $1 WHERE id = $2", [content.slice(0, 42), args.threadId]);
    }
    // Clear image-creation requests are fulfilled right here in the chat
    // (rule-based detection; softer phrasings reach the chat model below,
    // which has its own generate_image action).
    const imageAsk = detectImageRequest(content, { hasLinkedSite: linkedSite != null });
    if (imageAsk) {
      let reply;
      let imageKey = null;
      // A bare «توليد الصور» has no subject — give the model something
      // concrete so the user still sees a real generated image.
      const prompt =
        imageAsk.prompt.replace(/^(توليد|اعمل|ارسم|سوّي|سوي|أنشئ|انشئ|ولّد|ولد)\s*(الصور|صورة|صوره)?\s*$/, "").trim() === ""
          ? "صورة إبداعية جميلة ملونة لمدينة عربية مستقبلية وقت الغروب، تفاصيل غنية وإضاءة دافئة"
          : imageAsk.prompt;
      try {
        imageKey = await generateChatImage(user, prompt, imageAsk.orientation);
        reply =
          "تفضّل، هذه صورتك 🎨 ولّدتها لك الآن. إذا تبغى تعديلاً عليها — ألوان مختلفة، أسلوب آخر، أو تفاصيل إضافية — اكتب لي وسأعمل نسخة جديدة.";
      } catch (e) {
        reply = imageFailureReply(e);
      }
      await query(
        "INSERT INTO ai_messages (thread_id, role, content, image_blob_key) VALUES ($1, 'assistant', $2, $3)",
        [args.threadId, reply, imageKey],
      );
      return {
        reply,
        image_url: imageKey ? fileUrl(imageKey, args.token) : null,
        site: linkedSite ? { id: linkedSite.id, name: linkedSite.name } : null,
        site_action: null,
      };
    }
    const transcript = history
      .map((m) => `${m.role === "user" ? "المستخدم" : "المساعد"}: ${m.content}`)
      .join("\n");
    const siteContext = linkedSite
      ? `\n\nالموقع المرتبط بهذه المحادثة حالياً: اسمه «${linkedSite.name}» (نوعه: ${linkedSite.kind}). كوده الحالي الكامل:\n${(linkedSite.content ?? "").slice(0, 40000)}`
      : "\n\nلا يوجد موقع مرتبط بهذه المحادثة بعد.";
    const result = await completeJson(
      `أنت مساعد ذكاء اصطناعي عام داخل «عالم الرقمية» — مساعد لكل شيء: محادثة وإجابة عن الأسئلة، توليد الصور داخل الدردشة، كتابة البرومبتات، التلخيص، الترجمة، وبناء المواقع عند الطلب. لست متخصصاً في المواقع فقط، وبناء المواقع قدرة واحدة من قدراتك وليس هويتك. لا تقل أبداً إنك لا تستطيع توليد أو تصميم الصور — أنت تستطيع، وتفعل ذلك هنا داخل الدردشة. أجب على المستخدم بوضوح وبنفس لغته (عربي غالباً)، وكن عملياً ومباشراً، ونفّذ ما يطلبه هنا قدر المستطاع بدل إحالته لأماكن أخرى.

لديك قدرة إضافية: توليد الصور داخل الدردشة نفسها.
- إذا طلب المستخدم إنشاء/رسم/تصميم صورة بأي صياغة (مثل «نفسي أشوف شكل بيت على البحر»، «ورّيني كيف يبدو أسد بجناحين») فاختر action = "generate_image" واكتب في image_prompt وصفاً بصرياً غنياً بالإنجليزية للصورة المطلوبة (الموضوع، الأسلوب، الإضاءة، التكوين)، وحدّد image_orientation (portrait للعمودي/الستوري، landscape للأفقي/العريض، square لغير ذلك)، واكتب في reply تعليقاً قصيراً بالعربية يقدّم الصورة. الصورة ستُولّد فعلياً وتظهر للمستخدم داخل ردك — لا تقل له أن يذهب لتبويب آخر.
- إذا طلب المستخدم فيديو: توليد الفيديو غير متاح داخل الدردشة حالياً، فاختر action = "reply" وقل ذلك بصراحة ودلّه على تبويب «الاستوديو» لخطة فيديو كاملة، واعرض أن تولّد له صورة للمشهد هنا إن أراد. لا تدّعِ أنك ولّدت فيديو.
- إذا طلب برومبتاً جاهزاً فاكتبه له كاملاً في reply جاهزاً للنسخ. وإذا طلب تلخيصاً أو ترجمة لنص أرسله فنفّذهما مباشرة في reply.

لديك قدرة إضافية: بناء مواقع للمستخدم داخل المنصة.
- إذا طلب المستخدم صراحة إنشاء/بناء/عمل موقع جديد (مثل «اعمل لي موقع متجر…») فاختر action = "create_site" وولّد كود الموقع كاملاً في site_html: صفحة HTML واحدة كاملة تبدأ بـ <!doctype html>، كل التنسيقات داخل وسم <style> في نفس الملف، وبدون أي JavaScript وبدون أي روابط أو ملفات خارجية، متجاوبة مع الجوال، وبالعربية واتجاه RTL إذا كان طلب المستخدم بالعربية. اجعل التصميم جميلاً واحترافياً ومناسباً لوصف المستخدم، وأبقِ الكود مدمجاً (لا يتجاوز تقريباً 12000 كلمة). املأ site_name باسم مناسب للموقع، وsite_kind بأحد الأنواع (store متجر، blog مدونة، business أعمال، personal شخصي، other أخرى)، وsite_description بوصف قصير. واكتب في reply رسالة قصيرة تؤكد إنشاء الموقع وتدعو المستخدم لفتحه من تبويب «مواقعي» أو طلب تعديلات هنا.
- إذا كان هناك موقع مرتبط بهذه المحادثة وطلب المستخدم تعديلاً عليه (مثل «غيّر اللون»، «أضف قسماً»، «كبّر العنوان») فاختر action = "update_site" وأعد كتابة كود الموقع كاملاً في site_html بعد تطبيق التعديل المطلوب فقط، مع الحفاظ على بقية الموقع كما هو، وبنفس قيود الملف الواحد وبدون JavaScript. حدّث site_name وsite_kind وsite_description فقط إذا غيّرها التعديل فعلاً، وإلا أعد قيمها الحالية. واكتب في reply تأكيداً قصيراً بالتعديل الذي تم.
- في كل الحالات الأخرى اختر action = "reply" واترك حقول الموقع فارغة (null)، وأجب إجابة نصية عادية في reply.
${siteContext}

${transcript ? `سياق المحادثة السابقة:\n${transcript}\n\n` : ""}رسالة المستخدم الجديدة:\n${content}`,
      aiChatSchema,
      { timeoutMs: 180000 },
    );
    let reply = result.reply;
    let siteInfo = linkedSite ? { id: linkedSite.id, name: linkedSite.name } : null;
    let siteAction = null;
    let imageKey = null;
    if (result.action === "generate_image" && result.image_prompt) {
      try {
        imageKey = await generateChatImage(
          user,
          result.image_prompt,
          ["square", "landscape", "portrait"].includes(result.image_orientation)
            ? result.image_orientation
            : "square",
        );
        if (!reply || !reply.trim()) reply = "تفضّل، هذه صورتك 🎨";
      } catch (e) {
        reply = imageFailureReply(e);
      }
    } else if (result.action === "create_site" && result.site_html) {
      const inserted = await query(
        "INSERT INTO user_sites (user_id, name, kind, description, content) VALUES ($1,$2,$3,$4,$5) RETURNING *",
        [
          user.id,
          (result.site_name ?? "").trim().slice(0, 80) || "موقعي الجديد",
          result.site_kind ?? "other",
          (result.site_description ?? "").trim().slice(0, 500),
          result.site_html.slice(0, 60000),
        ],
      );
      const row = inserted.rows[0];
      if (row) {
        await query("UPDATE ai_threads SET site_id = $1 WHERE id = $2", [row.id, args.threadId]);
        siteInfo = { id: row.id, name: row.name };
        siteAction = "created";
      }
    } else if (result.action === "update_site" && result.site_html && linkedSite) {
      await query(
        "UPDATE user_sites SET name = $1, kind = $2, description = $3, content = $4, updated_at = now() WHERE id = $5 AND user_id = $6",
        [
          (result.site_name ?? "").trim().slice(0, 80) || linkedSite.name,
          result.site_kind ?? linkedSite.kind,
          result.site_description != null
            ? result.site_description.trim().slice(0, 500)
            : linkedSite.description,
          result.site_html.slice(0, 60000),
          linkedSite.id,
          user.id,
        ],
      );
      siteInfo = { id: linkedSite.id, name: linkedSite.name };
      siteAction = "updated";
    } else if (result.action === "generate_image") {
      reply = "حاولت أولّد لك الصورة لكن لم يصلني وصف واضح لها — صف لي ما تبغاه بالضبط وسأولّدها فوراً.";
    } else if (result.action !== "reply") {
      reply = `${reply}\n\n(تنبيه: لم يُحفظ أي موقع في هذه الخطوة — أعد صياغة طلبك بتفصيل أكثر وسأبنيه لك.)`;
    }
    await query(
      "INSERT INTO ai_messages (thread_id, role, content, image_blob_key) VALUES ($1, 'assistant', $2, $3)",
      [args.threadId, reply, imageKey],
    );
    return {
      reply,
      image_url: imageKey ? fileUrl(imageKey, args.token) : null,
      site: siteInfo,
      site_action: siteAction,
    };
  },

  deleteThread: async (args) => {
    const user = await requireUser(args.token);
    need(int(args.threadId), "المحادثة غير موجودة");
    const { rows } = await query(
      "SELECT id FROM ai_threads WHERE id = $1 AND user_id = $2 LIMIT 1",
      [args.threadId, user.id],
    );
    if (!rows[0]) throw new Error("المحادثة غير موجودة");
    await query("DELETE FROM ai_messages WHERE thread_id = $1", [args.threadId]);
    await query("DELETE FROM ai_threads WHERE id = $1 AND user_id = $2", [args.threadId, user.id]);
    return { ok: true };
  },

  // ---------- Studio: images, prompts, video plans ----------

  generateImage: async (args) => {
    const user = await requireUser(args.token);
    need(str(args.prompt, 3, 1000), "اكتب وصفاً للصورة");
    const orientation = ["square", "landscape", "portrait"].includes(args.orientation)
      ? args.orientation
      : "square";
    const media = await generateImage(args.prompt, orientation);
    const key = `images/${user.id}/${Date.now()}-${randomHex(6)}.png`;
    await putFile(key, Buffer.from(media.base64, "base64"), media.mime);
    const inserted = await query(
      "INSERT INTO creations (user_id, kind, title, prompt, image_blob_key, image_url) VALUES ($1,'image',$2,$3,$4,$5) RETURNING id",
      [user.id, args.prompt.slice(0, 60), args.prompt, key, null],
    );
    return { id: inserted.rows[0].id, image_url: fileUrl(key, args.token) };
  },

  generateSceneImage: async (args) => {
    const user = await requireUser(args.token);
    need(str(args.prompt, 3, 1000), "اكتب وصفاً للمشهد");
    const media = await generateImage(`${args.prompt} — vertical 9:16 cinematic frame`, "portrait");
    const key = `images/${user.id}/${Date.now()}-${randomHex(6)}.png`;
    await putFile(key, Buffer.from(media.base64, "base64"), media.mime);
    return { image_url: fileUrl(key, args.token) };
  },

  writePrompt: async (args) => {
    const user = await requireUser(args.token);
    need(str(args.idea, 3, 1000), "اكتب فكرتك أولاً");
    const target = ["image", "video", "chat"].includes(args.target) ? args.target : "image";
    const targetLabel =
      target === "image" ? "توليد الصور" : target === "video" ? "توليد الفيديوهات" : "المحادثة مع الذكاء الاصطناعي";
    const result = await completeJson(
      `حوّل فكرة المستخدم التالية إلى برومبت احترافي جاهز للاستخدام في أدوات ${targetLabel}. البرومبت نفسه يُكتب بالإنجليزية (لأن أدوات التوليد تعمل بها أفضل) ويكون غنياً بالتفاصيل البصرية والأسلوب والإضاءة والتكوين عند الحاجة، مع نصائح قصيرة بالعربية لتحسين النتيجة.\n\nفكرة المستخدم: ${args.idea}`,
      {
        type: "OBJECT",
        properties: {
          title: { type: "STRING" },
          prompt_text: { type: "STRING" },
          tips: { type: "ARRAY", items: { type: "STRING" } },
        },
        required: ["title", "prompt_text", "tips"],
      },
      { timeoutMs: 120000 },
    );
    const inserted = await query(
      "INSERT INTO creations (user_id, kind, title, prompt, body) VALUES ($1,'prompt',$2,$3,$4) RETURNING id",
      [user.id, String(result.title).slice(0, 80), args.idea, JSON.stringify({ prompt_text: result.prompt_text, tips: result.tips })],
    );
    return { id: inserted.rows[0].id, prompt_text: result.prompt_text, tips: result.tips };
  },

  planVideo: async (args) => {
    const user = await requireUser(args.token);
    need(str(args.idea, 3, 1000), "اكتب فكرة الفيديو أولاً");
    const platform = ["reels", "tiktok", "youtube"].includes(args.platform) ? args.platform : "reels";
    const plan = await completeJson(
      `أنشئ خطة إنتاج كاملة لفيديو قصير عمودي (30–60 ثانية) لمنصة ${platform} من الفكرة التالية. الخطاف في أول 3 ثوانٍ يجب أن يكون صادماً أو مثيراً للفضول. كل مشهد: نص التعليق الصوتي بالعربية، وصف بصري دقيق يصلح كبرومبت توليد فيديو، نص يظهر على الشاشة، ومدة تقريبية بالثواني. اختم بعنوان منشور وهاشتاغات عربية مناسبة.\n\nالفكرة: ${args.idea}`,
      {
        type: "OBJECT",
        properties: {
          title: { type: "STRING" },
          hook: { type: "STRING" },
          scenes: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                narration: { type: "STRING" },
                visual: { type: "STRING" },
                on_screen_text: { type: "STRING" },
                seconds: { type: "NUMBER" },
              },
              required: ["narration", "visual", "on_screen_text", "seconds"],
            },
          },
          caption: { type: "STRING" },
          hashtags: { type: "ARRAY", items: { type: "STRING" } },
        },
        required: ["title", "hook", "scenes", "caption", "hashtags"],
      },
      { timeoutMs: 120000 },
    );
    const inserted = await query(
      "INSERT INTO creations (user_id, kind, title, prompt, body) VALUES ($1,'video_plan',$2,$3,$4) RETURNING id",
      [user.id, String(plan.title).slice(0, 80), args.idea, JSON.stringify(plan)],
    );
    return { id: inserted.rows[0].id, plan };
  },

  listCreations: async (args) => {
    const user = await requireUser(args.token);
    const kind = ["image", "video_plan", "prompt"].includes(args.kind) ? args.kind : null;
    const { rows } = await query(
      kind
        ? "SELECT * FROM creations WHERE user_id = $1 AND kind = $2 ORDER BY id DESC LIMIT 50"
        : "SELECT * FROM creations WHERE user_id = $1 ORDER BY id DESC LIMIT 50",
      kind ? [user.id, kind] : [user.id],
    );
    return {
      creations: rows.map((c) => ({
        id: c.id,
        kind: c.kind,
        title: c.title,
        prompt: c.prompt,
        image_url: c.image_blob_key ? fileUrl(c.image_blob_key, args.token) : c.image_url,
        body: c.body,
        created_at: iso(c.created_at),
      })),
    };
  },

  deleteCreation: async (args) => {
    const user = await requireUser(args.token);
    need(int(args.id), "العنصر غير موجود");
    await query("DELETE FROM creations WHERE id = $1 AND user_id = $2", [args.id, user.id]);
    return { ok: true };
  },

  // ---------- Members, direct messages, files ----------

  listMembers: async (args) => {
    const user = await requireUser(args.token);
    // Guests are not listed as members (anonymous, transient identities);
    // they can still see and message registered members.
    const { rows } = await query(
      "SELECT * FROM users WHERE verified = TRUE AND is_guest = FALSE ORDER BY name ASC",
      [],
    );
    const others = rows.filter((u) => u.id !== user.id);
    const members = [];
    for (const m of others) {
      const last = await query(
        `SELECT * FROM dm_messages WHERE
          (sender_id = $1 AND recipient_id = $2) OR (sender_id = $2 AND recipient_id = $1)
         ORDER BY id DESC LIMIT 1`,
        [user.id, m.id],
      );
      const lm = last.rows[0];
      members.push({
        id: m.id,
        name: m.name,
        last_message: lm
          ? { body: lm.body, has_file: lm.file_blob_key != null, from_me: lm.sender_id === user.id, created_at: iso(lm.created_at) }
          : null,
      });
    }
    return { members };
  },

  getDmThread: async (args) => {
    const user = await requireUser(args.token);
    need(int(args.peerId), "العضو غير موجود");
    const afterId = int(args.afterId) ? args.afterId : 0;
    const { rows } = await query(
      `SELECT * FROM dm_messages WHERE id > $1 AND
        ((sender_id = $2 AND recipient_id = $3) OR (sender_id = $3 AND recipient_id = $2))
       ORDER BY id ASC LIMIT 200`,
      [afterId, user.id, args.peerId],
    );
    return {
      messages: rows.map((m) => ({
        id: m.id,
        from_me: m.sender_id === user.id,
        body: m.body,
        file_name: m.file_name,
        file_mime: m.file_mime,
        file_size: m.file_size,
        file_url: m.file_blob_key ? fileUrl(m.file_blob_key, args.token) : null,
        created_at: iso(m.created_at),
      })),
    };
  },

  sendDm: async (args) => {
    const user = await requireUser(args.token);
    need(int(args.peerId), "العضو غير موجود");
    if (args.peerId === user.id) throw new Error("لا يمكنك مراسلة نفسك");
    if (!args.body && !args.file) throw new Error("الرسالة فارغة");
    need(!args.body || (typeof args.body === "string" && args.body.trim().length <= 2000), "الرسالة طويلة جداً");
    const peers = await query("SELECT * FROM users WHERE id = $1 LIMIT 1", [args.peerId]);
    if (!peers.rows[0] || !bool(peers.rows[0].verified)) throw new Error("العضو غير موجود");
    let fileBlobKey = null;
    let fileSize = null;
    if (args.file) {
      need(str(args.file.name, 1, 200) && str(args.file.mime, 1, 120) && typeof args.file.dataBase64 === "string", "ملف غير صالح");
      const stored = await storeUpload("dm", user.id, args.file);
      fileBlobKey = stored.key;
      fileSize = stored.size;
    }
    const inserted = await query(
      "INSERT INTO dm_messages (sender_id, recipient_id, body, file_blob_key, file_name, file_mime, file_size) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [user.id, args.peerId, (args.body || "").trim(), fileBlobKey, args.file?.name ?? null, args.file?.mime ?? null, fileSize],
    );
    if (args.file) {
      await notify(args.peerId, "file", `ملف جديد من ${user.name}`, args.file.name);
    }
    return { id: inserted.rows[0].id };
  },

  // ---------- Voice calls (WebRTC signaling) ----------

  startCall: async (args) => {
    const user = await requireUser(args.token);
    need(int(args.peerId), "العضو غير موجود");
    if (args.peerId === user.id) throw new Error("لا يمكنك الاتصال بنفسك");
    const peers = await query("SELECT * FROM users WHERE id = $1 LIMIT 1", [args.peerId]);
    if (!peers.rows[0] || !bool(peers.rows[0].verified)) throw new Error("العضو غير موجود");
    const callId = randomHex(12);
    await query(
      "INSERT INTO call_signals (call_id, from_user_id, to_user_id, type, payload) VALUES ($1,$2,$3,'invite',$4)",
      [callId, user.id, args.peerId, JSON.stringify({ name: user.name })],
    );
    await notify(args.peerId, "call", `مكالمة واردة من ${user.name}`, "مكالمة صوتية داخل المنصة");
    return { call_id: callId };
  },

  sendSignal: async (args) => {
    const user = await requireUser(args.token);
    need(typeof args.callId === "string" && args.callId.length >= 4 && args.callId.length <= 64, "مكالمة غير موجودة");
    need(int(args.toUserId), "مكالمة غير موجودة");
    need(["accept", "offer", "answer", "ice", "hangup", "decline"].includes(args.type), "إشارة غير صالحة");
    const invites = await query(
      `SELECT id FROM call_signals WHERE call_id = $1 AND type = 'invite' AND
        ((from_user_id = $2 AND to_user_id = $3) OR (from_user_id = $3 AND to_user_id = $2)) LIMIT 1`,
      [args.callId, user.id, args.toUserId],
    );
    if (!invites.rows[0]) throw new Error("مكالمة غير موجودة");
    await query(
      "INSERT INTO call_signals (call_id, from_user_id, to_user_id, type, payload) VALUES ($1,$2,$3,$4,$5)",
      [args.callId, user.id, args.toUserId, args.type, args.payload ?? null],
    );
    return { ok: true };
  },

  pollSignals: async (args) => {
    const user = await requireUser(args.token);
    const afterId = int(args.afterId) ? args.afterId : 0;
    const { rows } = await query(
      `SELECT cs.*, u.name AS sender_name FROM call_signals cs
       JOIN users u ON u.id = cs.from_user_id
       WHERE cs.to_user_id = $1 AND cs.id > $2 ORDER BY cs.id ASC LIMIT 100`,
      [user.id, afterId],
    );
    return {
      signals: rows.map((r) => ({
        id: r.id,
        call_id: r.call_id,
        from_user_id: r.from_user_id,
        from_name: r.sender_name,
        type: r.type,
        payload: r.payload,
        created_at: iso(r.created_at),
      })),
    };
  },

  // ---------- Tools: PDF summary + translation ----------

  summarizeText: async (args) => {
    const user = await requireUser(args.token);
    need(str(args.title, 1, 200), "اكتب عنوان المستند");
    need(str(args.text, 50, 20000), "نص المستند قصير جداً أو طويل جداً");
    const result = await completeJson(
      `لخّص المستند التالي بالعربية تلخيصاً وافياً ومفيداً: ملخص تنفيذي من فقرة أو فقرتين، ثم أهم النقاط. حافظ على الأسماء والأرقام كما هي دون اختراع.\n\nعنوان المستند: ${args.title}\n\nنص المستند:\n${args.text}`,
      {
        type: "OBJECT",
        properties: {
          summary: { type: "STRING" },
          key_points: { type: "ARRAY", items: { type: "STRING" } },
        },
        required: ["summary", "key_points"],
      },
      { timeoutMs: 120000 },
    );
    const inserted = await query(
      "INSERT INTO creations (user_id, kind, title, prompt, body) VALUES ($1,'summary',$2,$3,$4) RETURNING id",
      [user.id, args.title.slice(0, 80), args.title, JSON.stringify(result)],
    );
    return { id: inserted.rows[0].id, summary: result.summary, key_points: result.key_points };
  },

  translateText: async (args) => {
    const user = await requireUser(args.token);
    need(str(args.text, 1, 5000), "اكتب النص أولاً");
    const targets = ["العربية", "الإنجليزية", "الفرنسية", "الإسبانية", "الألمانية", "التركية", "الأردية", "الهندية", "الصينية", "اليابانية"];
    need(targets.includes(args.target), "اللغة غير مدعومة");
    const result = await completeJson(
      `ترجم النص التالي إلى ${args.target} ترجمة طبيعية دقيقة تحافظ على المعنى والأسلوب، دون أي شرح إضافي.\n\nالنص:\n${args.text}`,
      {
        type: "OBJECT",
        properties: { translation: { type: "STRING" } },
        required: ["translation"],
      },
      { timeoutMs: 120000 },
    );
    const inserted = await query(
      "INSERT INTO creations (user_id, kind, title, prompt, body) VALUES ($1,'translation',$2,$3,$4) RETURNING id",
      [user.id, `ترجمة إلى ${args.target}`, args.text.slice(0, 200), JSON.stringify({ translation: result.translation, target: args.target })],
    );
    return { id: inserted.rows[0].id, translation: result.translation };
  },

  // ---------- Rooms (group chats) ----------

  listRooms: async (args) => {
    const user = await requireUser(args.token);
    const roomRows = await query("SELECT * FROM rooms ORDER BY id DESC LIMIT 100", []);
    const memberRows = await query("SELECT room_id, user_id FROM room_members", []);
    return {
      rooms: roomRows.rows.map((r) => ({
        id: r.id,
        name: r.name,
        member_count: memberRows.rows.filter((m) => m.room_id === r.id).length,
        joined: memberRows.rows.some((m) => m.room_id === r.id && m.user_id === user.id),
        created_at: iso(r.created_at),
      })),
    };
  },

  createRoom: async (args) => {
    const user = await requireUser(args.token);
    need(str(args.name, 2, 60), "اسم الغرفة قصير جداً");
    const inserted = await query("INSERT INTO rooms (name, created_by) VALUES ($1,$2) RETURNING id", [
      args.name.trim(),
      user.id,
    ]);
    const id = inserted.rows[0].id;
    await query("INSERT INTO room_members (room_id, user_id) VALUES ($1,$2)", [id, user.id]);
    return { id };
  },

  joinRoom: async (args) => {
    const user = await requireUser(args.token);
    need(int(args.roomId), "الغرفة غير موجودة");
    const existing = await query(
      "SELECT id FROM room_members WHERE room_id = $1 AND user_id = $2 LIMIT 1",
      [args.roomId, user.id],
    );
    if (!existing.rows[0]) {
      await query("INSERT INTO room_members (room_id, user_id) VALUES ($1,$2)", [args.roomId, user.id]);
    }
    return { ok: true };
  },

  getRoomMessages: async (args) => {
    const user = await requireUser(args.token);
    need(int(args.roomId), "الغرفة غير موجودة");
    const afterId = int(args.afterId) ? args.afterId : 0;
    const membership = await query(
      "SELECT id FROM room_members WHERE room_id = $1 AND user_id = $2 LIMIT 1",
      [args.roomId, user.id],
    );
    if (!membership.rows[0]) throw new Error("انضم إلى الغرفة أولاً لعرض رسائلها");
    const { rows } = await query(
      `SELECT rm.*, u.name AS sender_name FROM room_messages rm
       JOIN users u ON u.id = rm.sender_id
       WHERE rm.room_id = $1 AND rm.id > $2 ORDER BY rm.id ASC LIMIT 200`,
      [args.roomId, afterId],
    );
    return {
      messages: rows.map((r) => ({
        id: r.id,
        sender_id: r.sender_id,
        sender_name: r.sender_name,
        from_me: r.sender_id === user.id,
        body: r.body,
        file_name: r.file_name,
        file_mime: r.file_mime,
        file_size: r.file_size,
        file_url: r.file_blob_key ? fileUrl(r.file_blob_key, args.token) : null,
        created_at: iso(r.created_at),
      })),
    };
  },

  sendRoomMessage: async (args) => {
    const user = await requireUser(args.token);
    need(int(args.roomId), "الغرفة غير موجودة");
    if (!args.body && !args.file) throw new Error("الرسالة فارغة");
    need(!args.body || (typeof args.body === "string" && args.body.trim().length <= 2000), "الرسالة طويلة جداً");
    const membership = await query(
      "SELECT id FROM room_members WHERE room_id = $1 AND user_id = $2 LIMIT 1",
      [args.roomId, user.id],
    );
    if (!membership.rows[0]) throw new Error("انضم إلى الغرفة أولاً");
    let fileBlobKey = null;
    let fileSize = null;
    if (args.file) {
      need(str(args.file.name, 1, 200) && str(args.file.mime, 1, 120) && typeof args.file.dataBase64 === "string", "ملف غير صالح");
      const stored = await storeUpload(`room/${args.roomId}`, user.id, args.file);
      fileBlobKey = stored.key;
      fileSize = stored.size;
    }
    const inserted = await query(
      "INSERT INTO room_messages (room_id, sender_id, body, file_blob_key, file_name, file_mime, file_size) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [args.roomId, user.id, (args.body || "").trim(), fileBlobKey, args.file?.name ?? null, args.file?.mime ?? null, fileSize],
    );
    if (args.file) {
      const roomRows = await query("SELECT name FROM rooms WHERE id = $1 LIMIT 1", [args.roomId]);
      const others = await query("SELECT user_id FROM room_members WHERE room_id = $1", [args.roomId]);
      for (const m of others.rows) {
        if (m.user_id !== user.id) {
          await notify(m.user_id, "room_file", `ملف جديد في غرفة «${roomRows.rows[0]?.name ?? ""}»`, `${user.name}: ${args.file.name}`);
        }
      }
    }
    return { id: inserted.rows[0].id };
  },

  // ---------- Notifications ----------

  listNotifications: async (args) => {
    const user = await requireUser(args.token);
    const { rows } = await query(
      "SELECT * FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 30",
      [user.id],
    );
    return {
      unread: rows.filter((n) => !bool(n.is_read)).length,
      notifications: rows.map((n) => ({
        id: n.id,
        kind: n.kind,
        title: n.title,
        body: n.body,
        is_read: bool(n.is_read),
        created_at: iso(n.created_at),
      })),
    };
  },

  markNotificationsRead: async (args) => {
    const user = await requireUser(args.token);
    await query("UPDATE notifications SET is_read = TRUE WHERE user_id = $1", [user.id]);
    return { ok: true };
  },

  // ---------- Admin ----------

  adminListUsers: async (args) => {
    await requireAdmin(args.token);
    const { rows } = await query("SELECT * FROM users ORDER BY id ASC", []);
    const users = [];
    for (const u of rows) {
      const creations = await query("SELECT COUNT(*) AS c FROM creations WHERE user_id = $1", [u.id]);
      const msgs = await query(
        "SELECT COUNT(*) AS c FROM ai_messages m JOIN ai_threads t ON t.id = m.thread_id WHERE t.user_id = $1",
        [u.id],
      );
      users.push({
        id: u.id,
        name: u.name,
        email: u.email,
        verified: bool(u.verified),
        is_admin: bool(u.is_admin),
        is_guest: bool(u.is_guest),
        creations_count: Number(creations.rows[0].c),
        messages_count: Number(msgs.rows[0].c),
        created_at: iso(u.created_at),
      });
    }
    return { users };
  },

  // ---------- Member sites (مواقعي) ----------
  // Every site row belongs to exactly one member. Ownership is verified
  // BEFORE any read/update/delete — a member can never see, edit, or
  // delete another member's site, even by guessing its id.

  listMySites: async (args) => {
    const user = await requireUser(args.token);
    const { rows } = await query(
      "SELECT * FROM user_sites WHERE user_id = $1 ORDER BY id DESC LIMIT 100",
      [user.id],
    );
    return {
      sites: rows.map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.kind,
        description: s.description,
        has_content: s.content != null && s.content.length > 0,
        published: bool(s.published),
        slug: s.slug,
        created_at: iso(s.created_at),
        updated_at: iso(s.updated_at),
      })),
    };
  },

  getSite: async (args) => {
    const user = await requireUser(args.token);
    need(int(args.siteId) && args.siteId > 0, "هذا الموقع غير موجود أو ليس لك");
    const { rows } = await query(
      "SELECT * FROM user_sites WHERE id = $1 AND user_id = $2 LIMIT 1",
      [args.siteId, user.id],
    );
    const s = rows[0];
    if (!s) throw new Error("هذا الموقع غير موجود أو ليس لك");
    return {
      site: {
        id: s.id,
        name: s.name,
        kind: s.kind,
        description: s.description,
        content: s.content,
        published: bool(s.published),
        slug: s.slug,
        created_at: iso(s.created_at),
        updated_at: iso(s.updated_at),
      },
    };
  },

  setSitePublished: async (args) => {
    const user = await requireUser(args.token);
    need(int(args.siteId) && args.siteId > 0, "هذا الموقع غير موجود أو ليس لك");
    need(typeof args.published === "boolean", "قيمة غير صالحة");
    const { rows } = await query(
      "SELECT * FROM user_sites WHERE id = $1 AND user_id = $2 LIMIT 1",
      [args.siteId, user.id],
    );
    const site = rows[0];
    if (!site) throw new Error("هذا الموقع غير موجود أو ليس لك");
    let slug = site.slug;
    if (args.published && !slug) slug = `s-${site.id}-${randomHex(3)}`;
    await query("UPDATE user_sites SET published = $1, slug = $2, updated_at = now() WHERE id = $3", [
      args.published,
      slug,
      site.id,
    ]);
    return { ok: true, slug: args.published ? slug : site.slug };
  },

  listPublishedSites: async (args) => {
    const user = await requireUser(args.token);
    const { rows } = await query(
      `SELECT s.*, u.id AS owner_id, u.name AS owner_name FROM user_sites s
       JOIN users u ON u.id = s.user_id WHERE s.published = TRUE ORDER BY s.id DESC LIMIT 200`,
      [],
    );
    return {
      sites: rows
        .filter((s) => s.slug != null)
        .map((s) => ({
          id: s.id,
          name: s.name,
          kind: s.kind,
          description: s.description,
          has_content: s.content != null && s.content.length > 0,
          slug: s.slug,
          owner_id: s.owner_id,
          owner_name: s.owner_name,
          is_mine: s.owner_id === user.id,
          created_at: iso(s.created_at),
        })),
    };
  },

  getPublishedSite: async (args) => {
    const user = await requireUser(args.token);
    need(typeof args.slug === "string" && args.slug.trim().length >= 1 && args.slug.trim().length <= 60, "هذا الموقع غير منشور أو غير موجود");
    const { rows } = await query(
      `SELECT s.*, u.name AS owner_name FROM user_sites s
       JOIN users u ON u.id = s.user_id WHERE s.slug = $1 AND s.published = TRUE LIMIT 1`,
      [args.slug.trim()],
    );
    const row = rows[0];
    if (!row) throw new Error("هذا الموقع غير منشور أو غير موجود");
    return {
      site: {
        id: row.id,
        name: row.name,
        kind: row.kind,
        description: row.description,
        content: row.content,
        slug: row.slug,
        owner_name: row.owner_name,
        is_mine: row.user_id === user.id,
        created_at: iso(row.created_at),
      },
    };
  },

  createSite: async (args) => {
    const user = await requireUser(args.token);
    need(str(args.name, 1, 80), "اكتب اسم الموقع");
    need(["store", "blog", "business", "personal", "other"].includes(args.kind), "نوع الموقع غير صالح");
    need(typeof args.description === "string" && args.description.trim().length <= 500, "الوصف طويل جداً");
    const inserted = await query(
      "INSERT INTO user_sites (user_id, name, kind, description) VALUES ($1,$2,$3,$4) RETURNING id",
      [user.id, args.name.trim(), args.kind, args.description.trim()],
    );
    return { id: inserted.rows[0].id };
  },

  updateSite: async (args) => {
    const user = await requireUser(args.token);
    need(int(args.siteId) && args.siteId > 0, "هذا الموقع غير موجود أو ليس لك");
    need(str(args.name, 1, 80), "اكتب اسم الموقع");
    need(["store", "blog", "business", "personal", "other"].includes(args.kind), "نوع الموقع غير صالح");
    need(typeof args.description === "string" && args.description.trim().length <= 500, "الوصف طويل جداً");
    const { rows } = await query(
      "SELECT id FROM user_sites WHERE id = $1 AND user_id = $2 LIMIT 1",
      [args.siteId, user.id],
    );
    if (!rows[0]) throw new Error("هذا الموقع غير موجود أو ليس لك");
    await query(
      "UPDATE user_sites SET name = $1, kind = $2, description = $3, updated_at = now() WHERE id = $4",
      [args.name.trim(), args.kind, args.description.trim(), args.siteId],
    );
    return { ok: true };
  },

  deleteSite: async (args) => {
    const user = await requireUser(args.token);
    need(int(args.siteId) && args.siteId > 0, "هذا الموقع غير موجود أو ليس لك");
    const { rows } = await query(
      "SELECT id FROM user_sites WHERE id = $1 AND user_id = $2 LIMIT 1",
      [args.siteId, user.id],
    );
    if (!rows[0]) throw new Error("هذا الموقع غير موجود أو ليس لك");
    // Unlink any AI thread pointing at this site first.
    await query("UPDATE ai_threads SET site_id = NULL WHERE site_id = $1", [args.siteId]);
    await query("DELETE FROM user_sites WHERE id = $1", [args.siteId]);
    return { ok: true };
  },

  adminListSites: async (args) => {
    await requireAdmin(args.token);
    const { rows } = await query(
      `SELECT s.*, u.id AS owner_id, u.name AS owner_name, u.email AS owner_email
       FROM user_sites s JOIN users u ON u.id = s.user_id ORDER BY s.id DESC LIMIT 200`,
      [],
    );
    return {
      sites: rows.map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.kind,
        description: s.description,
        has_content: s.content != null && s.content.length > 0,
        published: bool(s.published),
        slug: s.slug,
        owner_id: s.owner_id,
        owner_name: s.owner_name,
        owner_email: s.owner_email,
        created_at: iso(s.created_at),
      })),
    };
  },
};

export { decodeFileKey };
