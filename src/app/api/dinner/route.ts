import { randomBytes } from "node:crypto";
import { z } from "zod";
import { adminClient } from "@/lib/db/admin";
import { inngest } from "@/lib/inngest/client";
import { fail, json } from "@/lib/api/helpers";

const createSchema = z.object({
  captainName: z.string().min(1).max(40),
  servings: z.number().int().min(1).max(12),
  timeLimitMinutes: z.number().int().min(10).max(240),
  budgetLimit: z.number().min(1).max(500),
});

export async function POST(req: Request) {
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Invalid dinner setup payload.");
  const { captainName, servings, timeLimitMinutes, budgetLimit } = parsed.data;

  const db = adminClient();
  const joinCode = randomBytes(3).toString("hex").toUpperCase();
  const { data: session, error } = await db
    .from("dinner_sessions")
    .insert({
      join_code: joinCode,
      status: "setup",
      mode: "solo",
      servings,
      time_limit_minutes: timeLimitMinutes,
      budget_limit: budgetLimit,
      engine_variant: "A",
      version: 1,
      expires_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    })
    .select("id")
    .single();
  if (error) return fail(error.message, 500);

  const { data: captain, error: captainError } = await db
    .from("participants")
    .insert({
      session_id: session.id,
      display_name: captainName,
      participant_type: "real",
      role: "captain",
      presence_status: "online",
    })
    .select("id")
    .single();
  if (captainError) return fail(captainError.message, 500);

  const { error: linkError } = await db
    .from("dinner_sessions")
    .update({ captain_participant_id: captain.id })
    .eq("id", session.id);
  if (linkError) return fail(linkError.message, 500);

  const { error: prefsError } = await db.from("participant_preferences").insert({
    session_id: session.id,
    participant_id: captain.id,
    preferences: { likes: [], dislikes: [] },
    allergies: [],
    dietary_restrictions: [],
  });
  if (prefsError) return fail(prefsError.message, 500);

  await db.from("operation_events").insert({
    session_id: session.id,
    event_type: "dinner.session.created",
    payload: { mode: "solo", joinCode },
    actor_id: captain.id,
  });
  await inngest.send({ name: "dinner.session.created", data: { sessionId: session.id } });

  return json({ sessionId: session.id, joinCode }, 201);
}
