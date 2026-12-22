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
  // A closed operation never reopens, even if a late evaluation finishes afterwards.
  const { error } = await db
    .from("dinner_sessions")
    .update({ status })
    .eq("id", sessionId)
    .not("status", "in", "(approved,cancelled)");
  if (error) throw new Error(error.message);
}

export async function isClosed(sessionId: string): Promise<boolean> {
  const db = adminClient();
  const { data, error } = await db.from("dinner_sessions").select("status").eq("id", sessionId).single();
  if (error) throw new Error(error.message);
  return ["approved", "cancelled"].includes(data.status);
}

// Why a proposal cannot be approved, or null when it can: it must belong to the session,
// still be current, and be the one the Review Board voted on without rejecting it.
// A tie is left to the captain.
export async function approvalBlocker(sessionId: string, proposalId: string): Promise<string | null> {
  const db = adminClient();
  const { data: proposal, error } = await db
    .from("recipe_proposals")
    .select("status")
    .eq("id", proposalId)
    .eq("session_id", sessionId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (await isClosed(sessionId)) return "This operation is already closed.";
  if (!proposal) return "That proposal is not part of this operation.";
  if (proposal.status === "rejected") return "The Review Board rejected this proposal.";
  if (proposal.status !== "proposed") return "This proposal is outdated: the operation was re-evaluated.";
  const { data: tally, error: tallyError } = await db
    .from("operation_events")
    .select("payload")
    .eq("session_id", sessionId)
    .eq("event_type", "dinner.voting.tallied")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (tallyError) throw new Error(tallyError.message);
  const result = tally?.payload as { proposalId: string; outcome: string } | undefined;
  if (result?.proposalId !== proposalId) return "The Review Board has not voted on this proposal.";
  if (result.outcome === "rejected") return "The Review Board rejected this proposal.";
  return null;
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
