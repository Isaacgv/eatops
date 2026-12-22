import { adminClient } from "@/lib/db/admin";
import { inngest } from "@/lib/inngest/client";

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

export async function bumpAndReevaluate(sessionId: string, reason: string) {
  const db = adminClient();
  const session = await getSession(sessionId);
  if (!session) throw new Error("session not found");
  const { error } = await db
    .from("dinner_sessions")
    .update({ version: session.version + 1 })
    .eq("id", sessionId);
  if (error) throw new Error(error.message);
  await inngest.send({
    name: "dinner.recipe.evaluation.requested",
    data: { sessionId, reason },
  });
}
