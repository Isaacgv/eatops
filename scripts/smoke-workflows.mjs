// Fase 4 smoke: full workflow catalog. Requires Next :3000, Dev Server :8288, Supabase local.
// Run with env loaded: set -a && . ./.env.local && set +a && node scripts/smoke-workflows.mjs
const BASE = "http://localhost:3000";
const DEV = "http://localhost:8288";
const SB = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function api(path, method = "GET", body, pid) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json", ...(pid ? { authorization: `Bearer ${pid}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}
async function ok(path, method, body, pid) {
  const { status, data } = await api(path, method, body, pid);
  if (status >= 400) throw new Error(`${method} ${path} -> ${status}: ${data.error ?? "?"}`);
  return data;
}
async function mutate(id, path, method, body, pid) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const s = await ok(`/api/dinner/${id}`, "GET", undefined, pid);
    const { status, data } = await api(`/api/dinner/${id}${path}`, method, { ...body, expectedVersion: s.session.version }, pid);
    if (status === 409) continue;
    if (status >= 400) throw new Error(`${method} ${path} -> ${status}: ${data.error ?? "?"}`);
    return data;
  }
  throw new Error("version conflict persisted");
}
async function waitForStatus(id, pid, statuses, timeoutMs = 120000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const s = await ok(`/api/dinner/${id}`, "GET", undefined, pid);
    if (statuses.includes(s.session.status)) return s;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`timeout waiting for ${statuses.join("|")}`);
}
// Filtered by name: the plain list is a short window that other sessions can fill up.
async function devEvents() {
  const res = await fetch(`${DEV}/v1/events?limit=100&name=dinner.recipe.evaluation.requested`);
  return (await res.json()).data ?? [];
}
async function sendDevEvent(name, data) {
  await fetch(`${DEV}/e/dev`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, data }),
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function dbIncidents(id) {
  if (!SERVICE) return [];
  const res = await fetch(`${SB}/rest/v1/operation_events?session_id=eq.${id}&event_type=eq.dinner.incident.raised&select=payload`, {
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` },
  });
  return res.json();
}

const results = [];
function check(name, okFlag, detail = "") {
  results.push(okFlag);
  console.log(okFlag ? "PASS" : "FAIL", name, detail);
}

// 1. Debounce (concept 8): 3 rapid adds -> ONE re-evaluation.
const solo = await ok("/api/dinner", "POST", { captainName: "Deb", servings: 4, timeLimitMinutes: 60, budgetLimit: 20, mode: "solo", engineVariant: "A" });
const sid = solo.sessionId;
const pid = solo.realtimeToken;
await waitForStatus(sid, pid, ["proposals_ready"]);
for (const [ingredientId, quantity] of [["spaghetti", 400], ["canned-tomato", 600], ["olive-oil", 40]]) {
  await mutate(sid, "/ingredients", "POST", { ingredientId, quantity }, pid);
}
// The debounced evaluation is sent ~3 s after the burst plus Dev Server scheduling latency;
// poll until it appears instead of checking at a fixed instant.
let events = await devEvents();
let evalCount = 0;
for (let i = 0; i < 15; i++) {
  await sleep(2000);
  events = await devEvents();
  evalCount = events.filter((e) => e.name === "dinner.recipe.evaluation.requested" && e.data.sessionId === sid).length;
  if (evalCount >= 2) break;
}
check("debounce groups 3 adds into 1 evaluation", evalCount === 2, `evaluations=${evalCount} (expected initial+1)`);

// 2. Invoke chain (concept 3): reaching proposals_ready with persisted top proposals
// requires the invoked safety/time/budget inspections to have completed.
const state = await ok(`/api/dinner/${sid}`, "GET", undefined, pid);
check("invoked inspections completed (proposals persisted)", state.proposals.length > 0, `proposals=${state.proposals.length}`);

// 3. Fan-out notifications (concept 9): captain got an in-app notification run.
check("notification delivered to real participant", state.events.some((e) => e.event_type === "dinner.notification.delivered"));

// 4. Batching (concept 11): 5 telemetry events -> 1 batch write.
for (let i = 0; i < 5; i++) {
  await ok(`/api/dinner/${sid}/telemetry`, "POST", { kind: "proposal.viewed" }, pid);
}
await sleep(7000);
const batched = await ok(`/api/dinner/${sid}`, "GET", undefined, pid);
const batch = batched.events.find((e) => e.event_type === "dinner.telemetry.batch");
check("telemetry batched into one write", batch?.payload?.count === 5, `count=${batch?.payload?.count}`);

// 5. Cron expiry (concept 5): expired session cancelled by expire-sessions.
if (SERVICE) {
  await fetch(`${SB}/rest/v1/dinner_sessions?id=eq.${sid}`, {
    method: "PATCH",
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "content-type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ expires_at: new Date(Date.now() - 3600000).toISOString() }),
  });
  await sendDevEvent("dinner.expiry.requested", {});
  await sleep(4000);
  const expiredState = await ok(`/api/dinner/${sid}`, "GET", undefined, pid);
  check("expire-sessions cancels expired session", expiredState.session.status === "cancelled", `status=${expiredState.session.status}`);
} else {
  console.log("SKIP expiry: SUPABASE_SERVICE_ROLE_KEY not set");
}

// 6. Session isolation (concept 6): two concurrent sessions evaluate independently.
const s1 = await ok("/api/dinner", "POST", { captainName: "Iso1", servings: 4, timeLimitMinutes: 60, budgetLimit: 20, mode: "solo", engineVariant: "A" });
const s2 = await ok("/api/dinner", "POST", { captainName: "Iso2", servings: 4, timeLimitMinutes: 60, budgetLimit: 20, mode: "solo", engineVariant: "A" });
await Promise.all([
  (async () => { for (const [i, q] of [["spaghetti", 400], ["canned-tomato", 600], ["onion", 1], ["garlic", 4], ["olive-oil", 40]]) await mutate(s1.sessionId, "/ingredients", "POST", { ingredientId: i, quantity: q }, s1.realtimeToken); })(),
  (async () => { for (const [i, q] of [["rice", 320], ["egg", 8], ["carrot", 2], ["soy-sauce", 40], ["olive-oil", 40], ["onion", 1]]) await mutate(s2.sessionId, "/ingredients", "POST", { ingredientId: i, quantity: q }, s2.realtimeToken); })(),
]);
const [r1, r2] = await Promise.all([waitForStatus(s1.sessionId, s1.realtimeToken, ["proposals_ready"]), waitForStatus(s2.sessionId, s2.realtimeToken, ["proposals_ready"])]);
check("concurrent sessions isolated", r1.proposals[0]?.recipe_id === "spaghetti-tomato" && r2.proposals[0]?.recipe_id === "fried-rice", `tops=${r1.proposals[0]?.recipe_id},${r2.proposals[0]?.recipe_id}`);

// 7. Demo scenarios (workflow F): real events, durable waits, certificate at the end.
// The scenarios are independent sessions, so they run concurrently.
await Promise.all(["normal-dinner", "allergy-detected", "last-minute-changes"].map(async (scenario) => {
  const demo = await ok("/api/demo", "POST", { scenario });
  const final = await waitForStatus(demo.sessionId, demo.realtimeToken, ["approved"], 180000);
  check(`demo ${scenario} completes with certificate`, Boolean(final.certificate?.certificateId), final.certificate?.certificateId);
  if (scenario === "allergy-detected") {
    const inc = await dbIncidents(demo.sessionId);
    check("allergy demo raises food-safety incident", inc.some((i) => i.payload?.recipeId === "pesto-pasta"), JSON.stringify(inc.map((i) => i.payload?.recipeId)));
    const proof = await ok(`/api/dinner/${demo.sessionId}/proof`, "GET", undefined, demo.realtimeToken);
    const rejected = proof.runs.filter((r) => r.workflow_name === "inspect-safety" && r.status === "failed");
    check("safety inspection fails fast on the declared allergen", rejected.some((r) => r.metadata.recipeId === "pesto-pasta"), rejected[0]?.metadata.reason);
  }
  if (scenario === "last-minute-changes") {
    events = await devEvents();
    const burstEvals = events.filter((e) => e.name === "dinner.recipe.evaluation.requested" && e.data.sessionId === demo.sessionId && e.data.reason === "demo-burst").length;
    check("last-minute demo debounces burst to 1 evaluation", burstEvals === 1, `burstEvals=${burstEvals}`);
  }
}));

console.log(results.every(Boolean) ? "WORKFLOWS SMOKE: ALL PASS" : "WORKFLOWS SMOKE: FAILURES");
process.exit(results.every(Boolean) ? 0 : 1);
