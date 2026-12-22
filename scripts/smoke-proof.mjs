// Fase 5 smoke: Technical Proof. Requires Next :3000, Dev Server :8288, Supabase local.
// Run: set -a && . ./.env.local && set +a && node scripts/smoke-proof.mjs
const BASE = "http://localhost:3000";
const DEV = "http://localhost:8288";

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
  const s = await ok(`/api/dinner/${id}`, "GET", undefined, pid);
  const { status, data } = await api(`/api/dinner/${id}${path}`, method, { ...body, expectedVersion: s.session.version }, pid);
  if (status >= 400) throw new Error(`${method} ${path} -> ${status}: ${data.error ?? "?"}`);
  return data;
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitForStableTop(id, pid, timeoutMs = 60000) {
  const start = Date.now();
  let lastKey = null, stable = 0;
  while (Date.now() - start < timeoutMs) {
    const s = await ok(`/api/dinner/${id}`, "GET", undefined, pid);
    const key = `${s.session.status}:${s.proposals[0]?.id}:${s.proposals.length}`;
    if (s.session.status === "proposals_ready" && key === lastKey) {
      stable += 1;
      if (stable >= 3) return s;
    } else stable = 0;
    lastKey = key;
    await sleep(1500);
  }
  throw new Error("timeout waiting for stable proposals");
}
const results = [];
function check(name, okFlag, detail = "") {
  results.push(okFlag);
  console.log(okFlag ? "PASS" : "FAIL", name, detail);
}

// Solo flow to approval.
const s = await ok("/api/dinner", "POST", { captainName: "Proof", servings: 4, timeLimitMinutes: 60, budgetLimit: 20, mode: "solo", engineVariant: "A" });
const id = s.sessionId, pid = s.realtimeToken;
await waitForStatus(id, pid, ["proposals_ready"]);
for (const [i, q] of [["spaghetti", 400], ["canned-tomato", 600], ["onion", 1], ["garlic", 4], ["olive-oil", 40], ["parmesan", 40], ["basil", 8]]) {
  await mutate(id, "/ingredients", "POST", { ingredientId: i, quantity: q }, pid);
}
await waitForStableTop(id, pid);
await mutate(id, "/voting", "POST", { action: "open" }, pid);
await waitForStatus(id, pid, ["voting"]);
await sleep(4000);
const top = (await ok(`/api/dinner/${id}`, "GET", undefined, pid)).proposals[0].id;
await mutate(id, "/vote", "POST", { proposalId: top, vote: "approve" }, pid);
await mutate(id, "/voting", "POST", { action: "close" }, pid);
await waitForStatus(id, pid, ["voted"]);
await mutate(id, "/approve", "POST", { proposalId: top }, pid);
await waitForStatus(id, pid, ["approved"]);
await sleep(2000);

const proof = await ok(`/api/dinner/${id}/proof`, "GET", undefined, pid);
const dept = (name) => proof.departments.find((d) => d.name === name);
const completed = ["Ingredient Intelligence", "Recipe Selection Bureau", "Time Management Office", "Food Safety Department", "Nutrition Committee", "Budget Control", "Preference Affairs", "Substitution Authority", "Quality Assurance", "Democratic Review Board", "Executive Approval", "Certificate Office"];
const allCompleted = completed.every((n) => dept(n)?.state === "completed");
check("all 12 departments reach completed", allCompleted, completed.map((n) => `${n}:${dept(n)?.state}`).join(" "));

const runNames = new Set(proof.runs.map((r) => r.workflow_name));
check("real runs recorded (core + inspections)", ["create-dinner", "evaluate-recipes", "inspect-safety", "inspect-time", "inspect-budget", "run-voting", "final-approval"].every((n) => runNames.has(n)), [...runNames].join(","));
check("runs carry real run IDs", proof.runs.every((r) => typeof r.inngest_run_id === "string" && r.inngest_run_id.length > 10));

// Cross-check a run ID against the Dev Server (must be a real execution).
const evalRun = proof.runs.find((r) => r.workflow_name === "evaluate-recipes");
const devRun = await fetch(`${DEV}/v1/runs/${evalRun.inngest_run_id}`);
check("run ID resolves in Dev Server", devRun.status === 200, `status=${devRun.status}`);

check("deterministic evaluations registered", proof.evaluations.some((e) => e.evaluation_type === "safety-compliance") && proof.evaluations.some((e) => e.evaluation_type === "recipe-completeness"), proof.evaluations.map((e) => e.evaluation_type).join(","));

// Allergy demo: Food Safety Department must end blocked.
const demo = await ok("/api/demo", "POST", { scenario: "allergy-detected" });
await waitForStatus(demo.sessionId, demo.realtimeToken, ["approved"], 180000);
await sleep(2000);
const demoProof = await ok(`/api/dinner/${demo.sessionId}/proof`, "GET", undefined, demo.realtimeToken);
// Food Safety inspects many recipes; the pesto blocking is captured as an incident
// (the department's final state is the last inspection, which clears the approved recipe).
const pestoIncident = demoProof.incidents.some((i) => i.payload?.recipeId === "pesto-pasta");
check("allergy demo raises pesto food-safety incident", pestoIncident, JSON.stringify(demoProof.incidents.map((i) => i.payload?.recipeId)));

console.log(results.every(Boolean) ? "PROOF SMOKE: ALL PASS" : "PROOF SMOKE: FAILURES");
process.exit(results.every(Boolean) ? 0 : 1);
