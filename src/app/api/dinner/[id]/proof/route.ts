import { adminClient } from "@/lib/db/admin";
import { DEPARTMENTS } from "@/lib/domain/departments";
import { fail, json, requireParticipant } from "@/lib/api/helpers";

// Technical Proof: real run IDs (workflow_runs), department states derived from execution
// events, and registered deterministic evaluations. Run IDs link to the Inngest dashboard.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireParticipant(id, req.headers.get("x-participant-id"));
  if (!me) return fail("Not a participant of this operation.", 403);

  const db = adminClient();
  const [deptEvents, runs, evaluations, incidents] = await Promise.all([
    db.from("operation_events").select("payload, created_at").eq("session_id", id).eq("event_type", "dinner.department.status").order("created_at", { ascending: true }),
    db.from("workflow_runs").select("inngest_run_id, workflow_name, status, started_at, finished_at, metadata").eq("session_id", id).order("started_at", { ascending: false }),
    db.from("evaluations").select("evaluation_type, score, reason, run_id, created_at").eq("session_id", id).order("created_at", { ascending: false }),
    db.from("operation_events").select("payload, created_at").eq("session_id", id).eq("event_type", "dinner.incident.raised").order("created_at", { ascending: false }),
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

  return json({
    departments,
    runs: runs.data ?? [],
    evaluations: evaluations.data ?? [],
    incidents: incidents.data ?? [],
    devServer: process.env.INNGEST_DEV_SERVER_URL ?? "http://localhost:8288",
  });
}
