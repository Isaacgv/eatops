// End-to-end smoke test for Solo Mode (Fase 2). Requires: Next dev on :3000,
// Inngest Dev Server on :8288, Supabase local running. Run: node scripts/smoke-solo.mjs
const BASE = "http://localhost:3000";

async function api(path, method = "GET", body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${data.error ?? "?"}`);
  return data;
}

async function waitForStatus(id, statuses, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const state = await api(`/api/dinner/${id}`);
    if (statuses.includes(state.session.status)) return state;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`timeout waiting for ${statuses.join("|")}`);
}

// Queued re-evaluations replace proposal rows; wait until the top proposal id is
// stable across several polls before acting on it.
async function waitForStableTop(id, timeoutMs = 60000) {
  const start = Date.now();
  let lastKey = null;
  let stable = 0;
  while (Date.now() - start < timeoutMs) {
    const state = await api(`/api/dinner/${id}`);
    const key = `${state.session.status}:${state.proposals[0]?.id}:${state.proposals.length}`;
    if (state.session.status === "proposals_ready" && key === lastKey) {
      stable += 1;
      if (stable >= 3) return state;
    } else {
      stable = 0;
    }
    lastKey = key;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("timeout waiting for stable proposals");
}

const results = [];
function check(name, ok, detail = "") {
  results.push(ok);
  console.log(ok ? "PASS" : "FAIL", name, detail);
}

// 1. Create the operation.
const created = await api("/api/dinner", "POST", {
  captainName: "Smoke Captain",
  servings: 4,
  timeLimitMinutes: 60,
  budgetLimit: 20,
});
const id = created.sessionId;
console.log("operation:", id, "join:", created.joinCode);

// 2. Virtual participants seeded + first evaluation completes.
let state = await waitForStatus(id, ["proposals_ready"]);
check("virtual participants seeded", state.participants.filter((p) => p.participant_type === "virtual").length === 3);
check("captain present", state.participants.some((p) => p.role === "captain"));

// 3. Stock the fridge for spaghetti-tomato (4 servings).
const items = [
  ["spaghetti", 400], ["canned-tomato", 600], ["onion", 1], ["garlic", 4],
  ["olive-oil", 40], ["parmesan", 40], ["basil", 8],
];
for (const [ingredientId, quantity] of items) {
  await api(`/api/dinner/${id}/ingredients`, "POST", { ingredientId, quantity });
}
state = await waitForStableTop(id);
const top = state.proposals[0];
check("spaghetti-tomato is top proposal", top?.recipe_id === "spaghetti-tomato", `top=${top?.recipe_id} score=${top?.score}`);
check("proposals carry explanations", top.evaluation_details.reasons.length > 0);

// 4. Open voting, virtual votes arrive, captain votes, close.
await api(`/api/dinner/${id}/voting`, "POST", { action: "open" });
state = await waitForStatus(id, ["voting"]);
await new Promise((r) => setTimeout(r, 4000));
state = await api(`/api/dinner/${id}`);
const virtualVotes = state.votes.filter((v) =>
  state.participants.find((p) => p.id === v.participant_id)?.participant_type === "virtual");
check("3 virtual votes cast", virtualVotes.length === 3, JSON.stringify(virtualVotes.map((v) => v.vote)));
const voteTarget = state.proposals[0].id;
await api(`/api/dinner/${id}/vote`, "POST", { proposalId: voteTarget, vote: "approve" });
await api(`/api/dinner/${id}/voting`, "POST", { action: "close" });
state = await waitForStatus(id, ["voted"]);
check("tally recorded", state.tally?.outcome === "approved", JSON.stringify(state.tally));

// 5. Captain approves; certificate issued.
await api(`/api/dinner/${id}/approve`, "POST", { proposalId: top.id });
state = await waitForStatus(id, ["approved"]);
check("certificate issued", Boolean(state.certificate?.certificateId), state.certificate?.certificateId);
check("final recipe has steps", top.evaluation_details.steps.length >= 3);
check("timeline shows certificate", state.events.some((e) => e.event_type === "dinner.certificate.issued"));

console.log(results.every(Boolean) ? "SOLO SMOKE: ALL PASS" : "SOLO SMOKE: FAILURES");
process.exit(results.every(Boolean) ? 0 : 1);
