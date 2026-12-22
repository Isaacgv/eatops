// Guards smoke: caller identity, approval rules and single event writes.
// Requires Next :3000, Dev Server :8288, Supabase local.
// Run: set -a && . ./.env.local && set +a && node scripts/smoke-guards.mjs
const BASE = "http://localhost:3000";
const DEV = "http://localhost:8288";
const SB = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SERVICE) throw new Error("SUPABASE_SERVICE_ROLE_KEY not set");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(path, method = "GET", body, headers = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const bearer = (token) => ({ authorization: `Bearer ${token}` });
async function ok(path, method, body, token) {
  const { status, data } = await call(path, method, body, token ? bearer(token) : {});
  if (status >= 400) throw new Error(`${method} ${path} -> ${status}: ${data.error ?? "?"}`);
  return data;
}
const read = (id, token) => ok(`/api/dinner/${id}`, "GET", undefined, token);
async function mutate(id, path, method, body, token) {
  const s = await read(id, token);
  return call(`/api/dinner/${id}${path}`, method, { ...body, expectedVersion: s.session.version }, bearer(token));
}
async function until(label, probe, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await probe();
    if (value) return value;
    await sleep(1000);
  }
  throw new Error(`timeout waiting for ${label}`);
}
async function rows(query) {
  const res = await fetch(`${SB}/rest/v1/${query}`, { headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` } });
  return res.json();
}
const results = [];
function check(name, passed, detail = "") {
  results.push(passed);
  console.log(passed ? "PASS" : "FAIL", name, detail);
}

const created = await ok("/api/dinner", "POST", { captainName: "Cap", servings: 4, timeLimitMinutes: 60, budgetLimit: 1, mode: "multiplayer" });
const id = created.sessionId;
const captain = created.realtimeToken;
const members = [];
for (const displayName of ["Mia", "Noa"]) {
  members.push((await ok("/api/join", "POST", { joinCode: created.joinCode, displayName })).realtimeToken);
}

// 1. The captain's public ID must not work as a credential.
const seen = await read(id, members[0]);
const captainId = seen.session.captain_participant_id;
const byId = await call(`/api/dinner/${id}`, "GET", undefined, { "x-participant-id": captainId });
check("public captain ID is not a credential", byId.status === 403, `status=${byId.status}`);
const [h, p, sig] = members[0].split(".");
const claims = JSON.parse(Buffer.from(p, "base64url").toString());
const forged = `${h}.${Buffer.from(JSON.stringify({ ...claims, participant_id: captainId })).toString("base64url")}.${sig}`;
const byForged = await call(`/api/dinner/${id}`, "GET", undefined, bearer(forged));
check("tampered token rejected", byForged.status === 403, `status=${byForged.status}`);

// 2. A rejected recipe cannot be approved, and the operation moves on.
const ready = await until("proposals", async () => {
  const s = await read(id, captain);
  return s.session.status === "proposals_ready" && s.proposals.length > 1 ? s : null;
});
const target = ready.proposals[0].id;
await mutate(id, "/voting", "POST", { action: "open" }, captain);
await until("voting", async () => (await read(id, captain)).session.status === "voting");
for (const token of [captain, ...members]) {
  const vote = await mutate(id, "/vote", "POST", { proposalId: target, vote: "reject" }, token);
  if (vote.status >= 400) throw new Error(`vote -> ${vote.status}`);
}
await until("virtual votes", async () => (await read(id, captain)).votes.length === 6);
await mutate(id, "/voting", "POST", { action: "close" }, captain);
const after = await until("tally", async () => {
  const s = await read(id, captain);
  return s.tally ? s : null;
});
check("vote outcome is rejected", after.tally.outcome === "rejected", JSON.stringify(after.tally));
check("rejected recipe leaves the proposals", after.session.status === "proposals_ready" && !after.proposals.some((x) => x.id === target));
const apiApprove = await mutate(id, "/approve", "POST", { proposalId: target }, captain);
check("API refuses the rejected recipe", apiApprove.status >= 400, `status=${apiApprove.status}`);

// The workflow enforces it too, for events that did not come through the API.
await fetch(`${DEV}/e/dev`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ name: "dinner.approval.requested", data: { sessionId: id, proposalId: target, participantId: captainId } }),
});
const failedRun = await until("failed approval", async () =>
  (await rows(`workflow_runs?session_id=eq.${id}&workflow_name=eq.final-approval&status=eq.failed&select=metadata`))[0]);
const decisions = await rows(`decisions?session_id=eq.${id}&select=id`);
check("workflow refuses the rejected recipe", decisions.length === 0, failedRun.metadata.reason);

// 3. A change closes voting at once, before the debounced re-evaluation starts.
await mutate(id, "/ingredients", "POST", { ingredientId: "rice", quantity: 200 }, captain);
const stale = await mutate(id, "/voting", "POST", { action: "open" }, captain);
check("voting cannot open on outdated proposals", stale.status === 400, `status=${stale.status}`);
await until("re-evaluation", async () => (await read(id, captain)).session.status === "proposals_ready");

// 4. Resuming a run must not write its events again.
const evals = await rows(`workflow_runs?session_id=eq.${id}&workflow_name=eq.evaluate-recipes&select=id`);
const starts = await rows(`operation_events?session_id=eq.${id}&event_type=eq.dinner.department.status&payload->>department=eq.Recipe%20Selection%20Bureau&payload->>state=eq.running&select=id`);
check("one start event per evaluation", evals.length > 0 && starts.length === evals.length, `evaluations=${evals.length} events=${starts.length}`);

console.log(results.every(Boolean) ? "GUARDS SMOKE: ALL PASS" : "GUARDS SMOKE: FAILURES");
process.exit(results.every(Boolean) ? 0 : 1);
