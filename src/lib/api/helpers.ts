import { participantFromToken } from "@/lib/auth/token";
import { adminClient } from "@/lib/db/admin";
import { inngest } from "@/lib/inngest/client";
import { setStatus } from "@/lib/inngest/shared";

export function json(data: unknown, status = 200) {
  return Response.json(data, { status });
}

export function fail(message: string, status = 400) {
  return json({ error: message }, status);
}

export async function getSession(id: string) {
  const db = adminClient();
  const { data, error } = await db.from("dinner_sessions").select("*").eq("id", id).single();
  if (error || !data) return null;
  return data;
}

export async function requireParticipant(sessionId: string, req: Request) {
  const token = req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  const participantId = token ? participantFromToken(token, sessionId) : null;
  if (!participantId) return null;
  const db = adminClient();
  const { data } = await db
    .from("participants")
    .select("id, role, participant_type, display_name")
    .eq("id", participantId)
    .eq("session_id", sessionId)
    .maybeSingle();
  return data;
}

// Optimistic concurrency: the version gate is atomic, so two simultaneous mutations
// cannot both succeed — the loser gets a conflict and must refresh.
export async function bumpVersion(sessionId: string, expectedVersion: number): Promise<boolean> {
  const db = adminClient();
  const { data, error } = await db
    .from("dinner_sessions")
    .update({ version: expectedVersion + 1 })
    .eq("id", sessionId)
    .eq("version", expectedVersion)
    .select("id");
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

// Domain change events feed schedule-reevaluation, which debounces bursts (concept 8)
// before requesting a single evaluation. The current proposals are outdated from this
// moment, so voting and approval stay closed until that evaluation finishes.
export async function emitChange(
  sessionId: string,
  name: "dinner.ingredient.added" | "dinner.ingredient.removed" | "dinner.preferences.updated",
  reason: string,
) {
  await setStatus(sessionId, "evaluating");
  await inngest.send({ name, data: { sessionId, reason } });
}

// A substantial change during voting invalidates the ballots and cancels the voting run
// (Inngest cancelOn). The re-evaluation that follows returns the session to proposals_ready.
export async function interruptVoting(sessionId: string, reason: string, actorId: string) {
  const db = adminClient();
  const { error } = await db
    .from("votes")
    .update({ invalidated_at: new Date().toISOString() })
    .eq("session_id", sessionId)
    .is("invalidated_at", null);
  if (error) throw new Error(error.message);
  await db.from("operation_events").insert({
    session_id: sessionId,
    event_type: "dinner.votes.invalidated",
    payload: { reason },
    actor_id: actorId,
  });
  await inngest.send({ name: "dinner.voting.interrupted", data: { sessionId } });
}
