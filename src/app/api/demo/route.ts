import { randomBytes } from "node:crypto";
import { z } from "zod";
import { adminClient } from "@/lib/db/admin";
import { inngest } from "@/lib/inngest/client";
import { realtimeToken } from "@/lib/auth/token";
import { fail, json } from "@/lib/api/helpers";

const demoSchema = z.object({
  scenario: z.enum(["normal-dinner", "allergy-detected", "last-minute-changes"]),
});

// Creates a demo operation shell synchronously (so the UI can redirect immediately);
// start-demo-scenario then stocks the fridge and drives the whole flow with real events.
export async function POST(req: Request) {
  const parsed = demoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Invalid demo scenario.");
  const { scenario } = parsed.data;

  const db = adminClient();
  const joinCode = randomBytes(3).toString("hex").toUpperCase();
  const { data: session, error } = await db
    .from("dinner_sessions")
    .insert({
      join_code: joinCode,
      status: "setup",
      mode: "demo",
      servings: 4,
      time_limit_minutes: 60,
      budget_limit: 20,
      engine_variant: "A",
      urgent: true,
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
      display_name: "You",
      participant_type: "real",
      role: "captain",
      presence_status: "online",
    })
    .select("id")
    .single();
  if (captainError) return fail(captainError.message, 500);

  await db.from("dinner_sessions").update({ captain_participant_id: captain.id }).eq("id", session.id);
  await db.from("participant_preferences").insert({
    session_id: session.id,
    participant_id: captain.id,
    preferences: { likes: [], dislikes: [] },
    allergies: [],
    dietary_restrictions: [],
  });
  await db.from("operation_events").insert({
    session_id: session.id,
    event_type: "dinner.session.created",
    payload: { mode: "demo", scenario, joinCode },
    actor_id: captain.id,
  });

  await inngest.send({ name: "dinner.session.created", data: { sessionId: session.id } });
  await inngest.send({
    name: "dinner.demo.requested",
    data: { sessionId: session.id, scenario, captainId: captain.id },
  });

  return json(
    {
      sessionId: session.id,
      joinCode,
      participantId: captain.id,
      realtimeToken: realtimeToken(session.id, captain.id),
    },
    201,
  );
}
