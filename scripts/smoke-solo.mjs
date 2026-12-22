// End-to-end smoke test for Solo Mode (Fase 2/3 API). Requires: Next dev on :3000,
// Inngest Dev Server on :8288, Supabase local running. Run: node scripts/smoke-solo.mjs
const BASE = "http://localhost:3000";
let pid = null;

async function api(path, method = "GET", body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(pid ? { authorization: `Bearer ${pid}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${data.error ?? "?"}`);
  return data;
}

async function mutate(id, path, method, body) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const s = await api(`/api/dinner/${id}`);
    const res = await fetch(`${BASE}/api/dinner/${id}${path}`, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${pid}` },
      body: JSON.stringify({ ...body, expectedVersion: s.session.version }),
    });
    if (res.status === 409) continue;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${data.error ?? "?"}`);
    return data;
  }
  throw new Error("version conflict persisted after retry");
}

async function waitForStatus(id, statuses, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const s = await api(`/api/dinner/${id}`);
    if (statuses.includes(s.session.status)) return s;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`timeout waiting for ${statuses.join("|")}`);
}

async function waitForStableTop(id, timeoutMs = 60000) {
  const start = Date.now();
  let lastKey = null;
  let stable = 0;
  while (Date.now() - start < timeoutMs) {
    const s = await api(`/api/dinner/${id}`);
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
function check(name, ok, detail = "") {
  results.push(ok);
  console.log(ok ? "PASS" : "FAIL", name, detail);
}

const created = await api("/api/dinner", "POST", {
  captainName: "Smoke Captain",
  servings: 4,
  timeLimitMinutes: 60,
  budgetLimit: 20,
  mode: "solo", engineVariant: "A",
});
const id = created.sessionId;
pid = created.realtimeToken;
console.log("operation:", id, "join:", created.joinCode);

let state = await waitForStatus(id, ["proposals_ready"]);
check("virtual participants seeded", state.participants.filter((p) => p.participant_type === "virtual").length === 3);
check("captain present", state.participants.some((p) => p.role === "captain"));

const items = [
  ["spaghetti", 400], ["canned-tomato", 600], ["onion", 1], ["garlic", 4],
  ["olive-oil", 40], ["parmesan", 40], ["basil", 8],
];
for (const [ingredientId, quantity] of items) {
  await mutate(id, "/ingredients", "POST", { ingredientId, quantity });
}
state = await waitForStableTop(id);
const top = state.proposals[0];
check("spaghetti-tomato is top proposal", top?.recipe_id === "spaghetti-tomato", `top=${top?.recipe_id} score=${top?.score}`);
check("proposals carry explanations", top.evaluation_details.reasons.length > 0);

await mutate(id, "/voting", "POST", { action: "open" });
state = await waitForStatus(id, ["voting"]);
await new Promise((r) => setTimeout(r, 4000));
state = await api(`/api/dinner/${id}`);
const virtualVotes = state.votes.filter((v) =>
  state.participants.find((p) => p.id === v.participant_id)?.participant_type === "virtual");
check("3 virtual votes cast", virtualVotes.length === 3, JSON.stringify(virtualVotes.map((v) => v.vote)));
const voteTarget = state.proposals[0].id;
await mutate(id, "/vote", "POST", { proposalId: voteTarget, vote: "approve" });
await mutate(id, "/voting", "POST", { action: "close" });
state = await waitForStatus(id, ["voted"]);
check("tally recorded", state.tally?.outcome === "approved", JSON.stringify(state.tally));

await mutate(id, "/approve", "POST", { proposalId: voteTarget });
state = await waitForStatus(id, ["approved"]);
check("certificate issued", Boolean(state.certificate?.certificateId), state.certificate?.certificateId);
check("final recipe has steps", top.evaluation_details.steps.length >= 3);
check("timeline shows certificate", state.events.some((e) => e.event_type === "dinner.certificate.issued"));

console.log(results.every(Boolean) ? "SOLO SMOKE: ALL PASS" : "SOLO SMOKE: FAILURES");
process.exit(results.every(Boolean) ? 0 : 1);
