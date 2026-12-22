// End-to-end smoke test for Multiplayer (Fase 3): join, permissions, version conflicts,
// vote invalidation, Realtime with session-scoped RLS. Run: node scripts/smoke-multiplayer.mjs
import { createClient } from "@supabase/supabase-js";

const BASE = "http://localhost:3000";
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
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
  throw new Error("version conflict persisted after retry");
}

async function waitForStatus(id, pid, statuses, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const s = await ok(`/api/dinner/${id}`, "GET", undefined, pid);
    if (statuses.includes(s.session.status)) return s;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`timeout waiting for ${statuses.join("|")}`);
}

async function waitForStableTop(id, pid, timeoutMs = 60000) {
  const start = Date.now();
  let lastKey = null;
  let stable = 0;
  while (Date.now() - start < timeoutMs) {
    const s = await ok(`/api/dinner/${id}`, "GET", undefined, pid);
    const key = `${s.session.status}:${s.proposals[0]?.id}:${s.proposals.length}`;
    if (s.session.status === "proposals_ready" && key === lastKey) {
      stable += 1;
      if (stable >= 3) return s;
    } else {
      stable = 0;
    }
    lastKey = key;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("timeout waiting for stable proposals");
}

const results = [];
function check(name, okFlag, detail = "") {
  results.push(okFlag);
  console.log(okFlag ? "PASS" : "FAIL", name, detail);
}

// 1. Captain creates a multiplayer operation; B joins with alias + restrictions.
const created = await ok("/api/dinner", "POST", {
  captainName: "Ana", servings: 4, timeLimitMinutes: 60, budgetLimit: 20, mode: "multiplayer", engineVariant: "A",
});
const id = created.sessionId;
const pidA = created.realtimeToken;
const joined = await ok("/api/join", "POST", {
  joinCode: created.joinCode, displayName: "Beto", diet: "vegetarian", allergies: ["nuts"],
});
const pidB = joined.realtimeToken;
check("join lands in the same session", joined.sessionId === id);

// 2. Permissions: strangers and members are bounded.
const stranger = await ok("/api/dinner", "POST", {
  captainName: "Eve", servings: 2, timeLimitMinutes: 60, budgetLimit: 20, mode: "solo", engineVariant: "A",
});
const otherId = stranger.sessionId;
const crossRead = await api(`/api/dinner/${id}`, "GET", undefined, stranger.realtimeToken);
check("cross-session read blocked", crossRead.status === 403, `status=${crossRead.status}`);
const noAuth = await api(`/api/dinner/${id}`);
check("unauthenticated read blocked", noAuth.status === 403, `status=${noAuth.status}`);

// 3. Realtime: B subscribes with its session-scoped token; A's changes arrive; other session's changes do not.
let realtimeEvents = 0;
let leakedEvents = 0;
let supabaseB = null;
if (ANON_KEY) {
  supabaseB = createClient(SUPABASE_URL, ANON_KEY, {
    accessToken: async () => joined.realtimeToken,
    auth: { persistSession: false },
  });
  // Custom JWTs must be pushed to the Realtime socket explicitly (accessToken alone
  // only covers PostgREST/Storage).
  await supabaseB.realtime.setAuth(joined.realtimeToken);
  // Own-session channel: must receive changes.
  const own = supabaseB.channel(`smoke-own:${id}`);
  own.on("postgres_changes", { event: "*", schema: "public", table: "ingredients", filter: `session_id=eq.${id}` },
    () => { realtimeEvents += 1; });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("subscribe timeout")), 15000);
    own.subscribe((s) => { if (s === "SUBSCRIBED") { clearTimeout(t); resolve(); } });
  });
  // Leak probe: a channel filtered on another session must deliver nothing (RLS).
  const probe = supabaseB.channel(`smoke-probe:${otherId}`);
  probe.on("postgres_changes", { event: "*", schema: "public", table: "ingredients", filter: `session_id=eq.${otherId}` },
    () => { leakedEvents += 1; });
  probe.subscribe();
  await new Promise((r) => setTimeout(r, 6000)); // Realtime warm-up (Fase 0 gotcha)
} else {
  console.log("SKIP realtime: NEXT_PUBLIC_SUPABASE_ANON_KEY not set");
}

// 4. B stocks the fridge; A sees it.
const items = [
  ["spaghetti", 400], ["canned-tomato", 600], ["onion", 1], ["garlic", 4],
  ["olive-oil", 40], ["parmesan", 40], ["basil", 8],
];
for (const [ingredientId, quantity] of items) {
  await mutate(id, "/ingredients", "POST", { ingredientId, quantity }, pidB);
}
const stateA = await waitForStableTop(id, pidA);
check("A sees B's ingredients", stateA.ingredients.length === items.length);
check("spaghetti-tomato top for both", stateA.proposals[0]?.recipe_id === "spaghetti-tomato");
check("nuts allergy blocks pesto-pasta", !stateA.proposals.some((p) => p.recipe_id === "pesto-pasta"));
if (ANON_KEY) {
  await mutate(otherId, "/ingredients", "POST", { ingredientId: "rice", quantity: 200 }, stranger.realtimeToken);
  await new Promise((r) => setTimeout(r, 3000));
  check("realtime delivered own-session changes", realtimeEvents > 0, `events=${realtimeEvents}`);
  check("realtime did not leak other session", leakedEvents === 0, `leaked=${leakedEvents}`);
}

// 5. Version conflict: two simultaneous adds with the same expected version.
const sBefore = await ok(`/api/dinner/${id}`, "GET", undefined, pidA);
const [r1, r2] = await Promise.all([
  api(`/api/dinner/${id}/ingredients`, "POST", { ingredientId: "lemon", quantity: 1, expectedVersion: sBefore.session.version }, pidA),
  api(`/api/dinner/${id}/ingredients`, "POST", { ingredientId: "parsley", quantity: 5, expectedVersion: sBefore.session.version }, pidB),
]);
check("one of two simultaneous adds conflicts", [r1.status, r2.status].filter((s) => s === 409).length === 1, `statuses=${r1.status},${r2.status}`);

// 6. Voting: captain-only open; member votes; fridge change invalidates ballots.
await waitForStableTop(id, pidA);
const memberOpen = await api(`/api/dinner/${id}/voting`, "POST", { action: "open", expectedVersion: (await ok(`/api/dinner/${id}`, "GET", undefined, pidB)).session.version }, pidB);
check("member cannot open voting", memberOpen.status === 403, `status=${memberOpen.status}`);
await mutate(id, "/voting", "POST", { action: "open" }, pidA);
await waitForStatus(id, pidA, ["voting"]);
await new Promise((r) => setTimeout(r, 4000));
await mutate(id, "/vote", "POST", { proposalId: (await ok(`/api/dinner/${id}`, "GET", undefined, pidB)).proposals[0].id, vote: "approve" }, pidB);
await mutate(id, "/ingredients", "POST", { ingredientId: "spinach", quantity: 100 }, pidA);
await waitForStatus(id, pidA, ["proposals_ready"]);
const invalidatedState = await ok(`/api/dinner/${id}`, "GET", undefined, pidA);
check("ballots invalidated by fridge change", invalidatedState.votes.some((v) => v.invalidated_at));
// The timeline API returns a bounded window; verify the invalidation event in the DB.
const invRes = await fetch(`${SUPABASE_URL}/rest/v1/operation_events?session_id=eq.${id}&event_type=eq.dinner.votes.invalidated&select=payload`, {
  headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` },
});
const invEvents = await invRes.json();
check("invalidation recorded", invEvents.length > 0, JSON.stringify(invEvents.map((e) => e.payload?.reason)));

// 7. Re-vote, close, captain-only approval, certificate.
await waitForStableTop(id, pidA);
await mutate(id, "/voting", "POST", { action: "open" }, pidA);
await waitForStatus(id, pidA, ["voting"]);
await new Promise((r) => setTimeout(r, 4000));
const target = (await ok(`/api/dinner/${id}`, "GET", undefined, pidA)).proposals[0].id;
await mutate(id, "/vote", "POST", { proposalId: target, vote: "approve" }, pidB);
await mutate(id, "/vote", "POST", { proposalId: target, vote: "approve" }, pidA);
await mutate(id, "/voting", "POST", { action: "close" }, pidA);
await waitForStatus(id, pidA, ["voted"]);
const memberApprove = await api(`/api/dinner/${id}/approve`, "POST", { proposalId: target, expectedVersion: (await ok(`/api/dinner/${id}`, "GET", undefined, pidB)).session.version }, pidB);
check("member cannot approve", memberApprove.status === 403, `status=${memberApprove.status}`);
await mutate(id, "/approve", "POST", { proposalId: target }, pidA);
const final = await waitForStatus(id, pidA, ["approved"]);
check("certificate issued", Boolean(final.certificate?.certificateId), final.certificate?.certificateId);

if (supabaseB) await supabaseB.removeAllChannels();
console.log(results.every(Boolean) ? "MULTIPLAYER SMOKE: ALL PASS" : "MULTIPLAYER SMOKE: FAILURES");
process.exit(results.every(Boolean) ? 0 : 1);
