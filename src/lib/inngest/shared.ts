import { adminClient } from "../db/admin";
import type { Constraints, ParticipantPreference } from "../engine/types";

export async function recordEvent(
  sessionId: string,
  eventType: string,
  payload: Record<string, unknown>,
  actorId?: string,
) {
  const db = adminClient();
  const { error } = await db.from("operation_events").insert({
    session_id: sessionId,
    event_type: eventType,
    payload,
    actor_id: actorId ?? null,
  });
  if (error) throw new Error(error.message);
}

export async function setStatus(sessionId: string, status: string) {
  const db = adminClient();
  const { error } = await db.from("dinner_sessions").update({ status }).eq("id", sessionId);
  if (error) throw new Error(error.message);
}

export async function loadPreferences(sessionId: string): Promise<ParticipantPreference[]> {
  const db = adminClient();
  const { data, error } = await db
    .from("participant_preferences")
    .select("participant_id, preferences, allergies, dietary_restrictions")
    .eq("session_id", sessionId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => {
    const prefs = row.preferences as { likes?: string[]; dislikes?: string[] };
    const diets = row.dietary_restrictions as string[];
    return {
      participantId: row.participant_id,
      diet: diets[0] === "vegetarian" || diets[0] === "vegan" ? diets[0] : undefined,
      allergies: row.allergies as ParticipantPreference["allergies"],
      likes: prefs.likes ?? [],
      dislikes: prefs.dislikes ?? [],
    };
  });
}

export async function loadConstraints(sessionId: string): Promise<Constraints> {
  const db = adminClient();
  const { data: session, error } = await db
    .from("dinner_sessions")
    .select("servings, time_limit_minutes, budget_limit")
    .eq("id", sessionId)
    .single();
  if (error) throw new Error(error.message);
  return {
    servings: session.servings,
    timeLimitMinutes: session.time_limit_minutes,
    budgetLimit: Number(session.budget_limit),
    preferences: await loadPreferences(sessionId),
  };
}

// Technical Proof: record a real Inngest run (runId comes from the SDK context).
// First call inserts with a real started_at; later calls preserve it and update status.
export async function recordRun(
  sessionId: string,
  runId: string,
  workflowName: string,
  status: "running" | "completed" | "failed",
  metadata: Record<string, unknown> = {},
) {
  const db = adminClient();
  const { data: existing } = await db
    .from("workflow_runs")
    .select("id")
    .eq("inngest_run_id", runId)
    .maybeSingle();
  const now = new Date().toISOString();
  if (existing) {
    await db
      .from("workflow_runs")
      .update({ status, finished_at: status === "running" ? null : now, metadata })
      .eq("id", existing.id);
  } else {
    await db.from("workflow_runs").insert({
      session_id: sessionId,
      inngest_run_id: runId,
      workflow_name: workflowName,
      status,
      started_at: now,
      finished_at: status === "running" ? null : now,
      metadata,
    });
  }
}

// Control Tower: department states derive from real execution, never from animation.
export async function recordDepartment(
  sessionId: string,
  department: string,
  state: "pending" | "running" | "completed" | "waiting" | "blocked" | "failed",
  detail: string,
) {
  await recordEvent(sessionId, "dinner.department.status", { department, state, detail });
}
