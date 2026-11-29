// Smoke test for the standalone «عالم الرقمية» server.
// Runs against the in-memory pg-mem database (ALLOW_DEV_CODE=true, no
// real Postgres, no Resend, no Gemini key) — it verifies the HTTP surface,
// auth flows, ownership rules, lockout and the admin gate. It does NOT
// prove the same against real Supabase Postgres, Resend delivery, or
// Gemini — those need the live deploy (see README).

const BASE = process.env.SMOKE_BASE || "http://localhost:3000";
const OWNER = "anas1437amen@gmail.com";
const USER2 = "test2@example.com";

let passed = 0;
let failed = 0;
function ok(name, cond, extra = "") {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.log(`  ✗ ${name} ${extra}`);
  }
}

async function call(action, args = {}) {
  const res = await fetch(`${BASE}/api/actions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, args }),
  });
  const body = await res.json();
  return { status: res.status, ...body };
}

async function main() {
  console.log("== smoke: health ==");
  const healthRes = await fetch(`${BASE}/api/health`);
  const health = await healthRes.json();
  ok("health ok", healthRes.ok && health.ok === true, JSON.stringify(health));
  ok("db is memory (no DATABASE_URL here)", health.db === "memory", health.db);
  ok("ai not configured without a key", health.ai === false, String(health.ai));
  ok("email not configured without a key", health.email === false, String(health.email));

  console.log("== smoke: owner registration ==");
  const reg = await call("register", {
    name: "أنس",
    email: OWNER,
    password: "TestPass123",
  });
  ok("register returns needsVerification", reg.result?.needsVerification === true, JSON.stringify(reg));
  ok("register returns devCode when ALLOW_DEV_CODE=true", typeof reg.result?.devCode === "string" && reg.result.devCode.length === 6, JSON.stringify(reg));
  ok("register does NOT return a session token before verification", !reg.result?.token);

  const verify = await call("verifyEmail", { email: OWNER, code: reg.result.devCode });
  ok("verify with dev code succeeds", !!verify.result?.token && verify.result.user?.is_admin === true, JSON.stringify(verify));
  const ownerToken = verify.result?.token;

  const me = await call("me", { token: ownerToken });
  ok("me returns owner with admin", me.result?.user?.email === OWNER && me.result?.user?.is_admin === true, JSON.stringify(me));

  console.log("== smoke: AI chat without a Gemini key ==");
  const thread = await call("createThread", { token: ownerToken, title: "تجربة" });
  ok("createThread works", !!thread.result?.id, JSON.stringify(thread));
  const ai = await call("sendAiMessage", { token: ownerToken, threadId: thread.result.id, content: "مرحبا" });
  ok("sendAiMessage fails clearly without a key (no fake reply)", !!ai.error && /GEMINI_API_KEY/.test(ai.error), JSON.stringify(ai));

  console.log("== smoke: member sites ==");
  const site = await call("createSite", { token: ownerToken, name: "موقعي الأول", kind: "personal", description: "تجربة" });
  ok("createSite works", !!site.result?.id, JSON.stringify(site));
  const mine = await call("listMySites", { token: ownerToken });
  ok("listMySites shows the site", mine.result?.sites?.length === 1, JSON.stringify(mine));
  const pub = await call("setSitePublished", { token: ownerToken, siteId: site.result.id, published: true });
  ok("publish returns a slug", typeof pub.result?.slug === "string", JSON.stringify(pub));
  const pubList = await call("listPublishedSites", { token: ownerToken });
  ok("published site is listed", pubList.result?.sites?.some((s) => s.slug === pub.result.slug) === true, JSON.stringify(pubList));

  console.log("== smoke: second user + ownership isolation ==");
  const reg2 = await call("register", { name: "مستخدم2", email: USER2, password: "TestPass123" });
  const v2 = await call("verifyEmail", { email: USER2, code: reg2.result.devCode });
  const token2 = v2.result?.token;
  ok("second user registers and verifies", !!token2, JSON.stringify(v2));
  const steal = await call("getSite", { token: token2, siteId: site.result.id });
  ok("other user cannot read my site (ownership enforced)", !!steal.error, JSON.stringify(steal));
  const members = await call("listMembers", { token: ownerToken });
  ok("listMembers hides emails from other members", members.result?.members?.every((m) => !("email" in m)), JSON.stringify(members));
  const dm = await call("sendDm", { token: token2, peerId: me.result.user.id, body: "سلام" });
  ok("DM send works", !!dm.result?.id, JSON.stringify(dm));
  const dmThread = await call("getDmThread", { token: ownerToken, peerId: v2.result.user.id });
  ok("DM thread shows the message", dmThread.result?.messages?.some((m) => m.body === "سلام") === true, JSON.stringify(dmThread));

  console.log("== smoke: file download auth ==");
  const dmFile = await call("sendDm", {
    token: token2,
    peerId: me.result.user.id,
    body: "ملف",
    file: {
      name: "note.txt",
      mime: "text/plain",
      dataBase64: Buffer.from("hello file").toString("base64"),
    },
  });
  ok("DM with file works", !!dmFile.result?.id, JSON.stringify(dmFile));
  const dmThread2 = await call("getDmThread", { token: ownerToken, peerId: v2.result.user.id });
  const fileMsg = dmThread2.result?.messages?.find((m) => m.file_name === "note.txt");
  ok("file URL is present on the message", !!fileMsg?.file_url, JSON.stringify(fileMsg));
  if (fileMsg?.file_url) {
    const dl = await fetch(`${BASE}${fileMsg.file_url}`);
    const text = await dl.text();
    ok("file downloads with correct content for recipient", dl.ok && text === "hello file", `status=${dl.status} body=${text}`);
    const dlAnon = await fetch(`${BASE}${fileMsg.file_url.replace(/token=[^&]+/, "token=badtoken")}`);
    ok("file download without a valid token is refused", dlAnon.status === 404, `status=${dlAnon.status}`);
  }

  console.log("== smoke: admin ==");
  const adminUsers = await call("adminListUsers", { token: ownerToken });
  ok("admin sees both users (with emails)", adminUsers.result?.users?.length === 2, JSON.stringify(adminUsers));
  const adminSites = await call("adminListSites", { token: ownerToken });
  ok("admin sees the published site", adminSites.result?.sites?.length === 1, JSON.stringify(adminSites));
  const adminDenied = await call("adminListUsers", { token: token2 });
  ok("non-admin cannot list users", !!adminDenied.error, JSON.stringify(adminDenied));

  console.log("== smoke: login lockout (8 wrong passwords) ==");
  for (let i = 0; i < 8; i++) {
    await call("login", { email: USER2, password: "WrongPass1" });
  }
  const locked = await call("login", { email: USER2, password: "TestPass123" });
  // login returns ok:false (not a thrown error) on lockout — check the result.
  ok("account locks after 8 failures (even the right password is refused)", locked.result?.ok === false && /15 دقيقة/.test(locked.result?.error ?? ""), JSON.stringify(locked));

  console.log("== smoke: logout ==");
  const out = await call("logout", { token: ownerToken });
  ok("logout ok", out.result?.ok === true, JSON.stringify(out));
  const meAfter = await call("me", { token: ownerToken });
  // me returns { user: null } for an invalid session, not a thrown error.
  ok("token stops working after logout", meAfter.result?.user == null, JSON.stringify(meAfter));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error("smoke crashed:", e);
  process.exit(1);
});
