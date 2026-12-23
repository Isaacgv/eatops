import { adminClient } from "@/lib/db/admin";
import { DEPARTMENTS } from "@/lib/domain/departments";
import { fail, json, requireParticipant } from "@/lib/api/helpers";

// Technical Proof: real run IDs (workflow_runs), department states derived from execution
// events, and registered deterministic evaluations. Run IDs link to the Inngest dashboard.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireParticipant(id, req);
  if (!me) return fail("Not a participant of this operation.", 403);

  const db = adminClient();
  const [deptEvents, runs, evaluations, incidents, session, feedback] = await Promise.all([
    db.from("operation_events").select("payload, created_at").eq("session_id", id).eq("event_type", "dinner.department.status").order("created_at", { ascending: true }),
    db.from("workflow_runs").select("inngest_run_id, workflow_name, status, started_at, finished_at, metadata").eq("session_id", id).order("started_at", { ascending: false }),
    db.from("evaluations").select("evaluation_type, score, reason, run_id, created_at").eq("session_id", id).order("created_at", { ascending: false }),
    db.from("operation_events").select("payload, created_at").eq("session_id", id).eq("event_type", "dinner.incident.raised").order("created_at", { ascending: false }),
    db.from("dinner_sessions").select("engine_variant").eq("id", id).single(),
    db.from("evaluations").select("score, dinner_sessions(engine_variant)").eq("evaluation_type", "user-feedback"),
  ]);

  const latest = new Map<string, { state: string; detail: string; at: string }>();
  for (const e of deptEvents.data ?? []) {
    const p = e.payload as { department: string; state: string; detail: string };
    latest.set(p.department, { state: p.state, detail: p.detail, at: e.created_at });
  }
  const departments = DEPARTMENTS.map((name, i) => ({
    number: i + 1,
    name,
    state: latest.get(name)?.state ?? "pending",
    detail: latest.get(name)?.detail ?? "not started",
    at: latest.get(name)?.at ?? null,
  }));

  // Anonymous totals across all operations: the A/B comparison needs more than one dinner.
  const experiment = (["A", "B"] as const).map((variant) => {
    const scores = (feedback.data ?? [])
      .filter((f) => (f.dinner_sessions as unknown as { engine_variant: string }).engine_variant === variant)
      .map((f) => Number(f.score));
    return { variant, responses: scores.length, positive: scores.filter((s) => s === 1).length };
  });

  return json({
    variant: session.data?.engine_variant ?? null,
    experiment,
    departments,
    runs: runs.data ?? [],
    evaluations: evaluations.data ?? [],
    incidents: incidents.data ?? [],
    // Visitors cannot open a private Inngest Cloud dashboard, so runs are linked only locally.
    devServer: process.env.NODE_ENV === "production" ? null : (process.env.INNGEST_DEV_SERVER_URL ?? "http://localhost:8288"),
  });
}
