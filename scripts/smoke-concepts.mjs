// Concepts smoke: voting deadline, cancellation, engine experiment with feedback, nutrition.
// Requires Next :3000 and Dev Server :8288. Run: node scripts/smoke-concepts.mjs
const BASE = "http://localhost:3000";
const DEV = "http://localhost:8288";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(path, method = "GET", body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function ok(path, method, body, token) {
  const { status, data } = await call(path, method, body, token);
  if (status >= 400) throw new Error(`${method} ${path} -> ${status}: ${data.error ?? "?"}`);
  return data;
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
const results = [];
function check(name, passed, detail = "") {
  results.push(passed);
  console.log(passed ? "PASS" : "FAIL", name, detail);
}

async function open(engineVariant) {
  const s = await ok("/api/dinner", "POST", { captainName: "Concept", servings: 4, timeLimitMinutes: 60, budgetLimit: 40, mode: "solo", engineVariant });
  const dinner = {
    id: s.sessionId,
    read: () => ok(`/api/dinner/${s.sessionId}`, "GET", undefined, s.realtimeToken),
    proof: () => ok(`/api/dinner/${s.sessionId}/proof`, "GET", undefined, s.realtimeToken),
    call: (path, body) => call(`/api/dinner/${s.sessionId}${path}`, "POST", body, s.realtimeToken),
    act: async (path, body) => {
      const { session } = await dinner.read();
      return ok(`/api/dinner/${s.sessionId}${path}`, "POST", { ...body, expectedVersion: session.version }, s.realtimeToken);
    },
    status: (status) => until(status, async () => {
      const state = await dinner.read();
      return state.session.status === status ? state : null;
    }),
  };
  await dinner.status("proposals_ready");
  return dinner;
}
const run = (proof, name) => proof.runs.find((r) => r.workflow_name === name);

async function deadline() {
  const d = await open("A");
  const due = Date.now() + 8000;
  await fetch(`${DEV}/e/dev`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "dinner.voting.opened", data: { sessionId: d.id, deadline: new Date(due).toISOString() } }),
  });
  const state = await until("tally", async () => {
    const s = await d.read();
    return s.tally ? s : null;
  });
  check("deadline closes the vote", state.tally.closedBy === "deadline" && Date.now() >= due, `late by ${Date.now() - due} ms`);
  await until("deadline run", async () => run(await d.proof(), "voting-deadline")?.status === "completed");
}

async function cancellation() {
  const d = await open("A");
  await d.act("/voting", { action: "open" });
  await d.status("voting");
  await until("both runs", async () => {
    const p = await d.proof();
    return run(p, "run-voting") && run(p, "voting-deadline");
  });
  await sleep(2000);
  check("captain cancels the operation", (await d.call("/cancel")).status === 200);
  check("cancelling twice is refused", (await d.call("/cancel")).status === 409);
  const proof = await until("cancelled runs", async () => {
    const p = await d.proof();
    return run(p, "run-voting").status === "cancelled" && run(p, "voting-deadline").status === "cancelled" ? p : null;
  }, 20000).catch(() => null);
  check("waiting runs are recorded as cancelled", proof !== null);
  check("session stays cancelled", (await d.read()).session.status === "cancelled");
}

async function experimentFeedback() {
  const d = await open("B");
  const ready = await d.read();
  const top = ready.proposals[0];
  check("nutrition is estimated from the ingredients", top.evaluation_details.nutrition.kcal > 0, `${top.recipe_id}: ${JSON.stringify(top.evaluation_details.nutrition)}`);
  check("variant B produced the proposal", top.evaluation_details.experiment.variant === "B");
  check("feedback is closed before approval", (await d.call("/feedback", { helpful: true })).status === 409);
  await d.act("/voting", { action: "open" });
  await d.status("voting");
  await until("virtual votes", async () => (await d.read()).votes.length === 3);
  await fetch(`${DEV}/e/dev`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "dinner.recipe.evaluation.requested", data: { sessionId: d.id, reason: "duplicate" } }),
  });
  await until("duplicate evaluation", async () => (await d.proof()).runs.some((r) => r.metadata.skipped === "inputs unchanged"));
  const during = await d.read();
  check("a duplicate evaluation keeps the vote open", during.session.status === "voting" && during.proposals[0].id === top.id);
  await d.act("/vote", { proposalId: top.id, vote: "approve" });
  await d.act("/voting", { action: "close" });
  await d.status("voted");
  await d.act("/approve", { proposalId: top.id });
  await d.status("approved");
  await d.act("/feedback", { helpful: true });
  await d.act("/feedback", { helpful: false });
  const proof = await d.proof();
  const mine = proof.evaluations.filter((e) => e.evaluation_type === "user-feedback");
  check("changing the verdict replaces it", mine.length === 1 && Number(mine[0].score) === 0, `rows=${mine.length}`);
  check("feedback points at the evaluation run", proof.runs.some((r) => r.workflow_name === "evaluate-recipes" && r.inngest_run_id === mine[0]?.run_id));
  check("experiment totals include variant B", proof.variant === "B" && proof.experiment.find((e) => e.variant === "B").responses > 0);
  const scored = await until("score run", async () => {
    const events = (await (await fetch(`${DEV}/v1/events?limit=100&name=dinner.feedback.submitted`)).json()).data ?? [];
    const mineEvents = events.filter((e) => e.data?.sessionId === d.id);
    if (mineEvents.length < 2) return null;
    const runs = (await Promise.all(mineEvents.map(async (e) =>
      (await (await fetch(`${DEV}/v1/events/${e.internal_id ?? e.id}/runs`)).json()).data ?? []))).flat();
    return runs.length >= 2 && runs.every((r) => r.ended_at) ? runs : null;
  }, 40000).catch((e) => [{ status: e.message }]);
  check("scores accepted by the official API", scored.every((r) => r.status === "Completed"), scored.map((r) => r.status).join(","));
}

const lanes = await Promise.allSettled([deadline(), cancellation(), experimentFeedback()]);
for (const lane of lanes) if (lane.status === "rejected") check("lane finished", false, lane.reason.message);
console.log(results.every(Boolean) ? "CONCEPTS SMOKE: ALL PASS" : "CONCEPTS SMOKE: FAILURES");
process.exit(results.every(Boolean) ? 0 : 1);
