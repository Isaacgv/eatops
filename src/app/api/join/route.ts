import { z } from "zod";
import { adminClient } from "@/lib/db/admin";
import { realtimeToken } from "@/lib/auth/token";
import { fail, json } from "@/lib/api/helpers";
import { allergenEnum } from "@/lib/catalog/schema";

const joinSchema = z.object({
  joinCode: z.string().min(4).max(12),
  displayName: z.string().min(1).max(40),
  diet: z.enum(["vegetarian", "vegan"]).optional(),
  allergies: z.array(allergenEnum).default([]),
});

export async function POST(req: Request) {
  const parsed = joinSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Invalid join payload.");
  const { joinCode, displayName, diet, allergies } = parsed.data;

  const db = adminClient();
  const { data: session } = await db
    .from("dinner_sessions")
    .select("id, status, expires_at")
    .eq("join_code", joinCode.toUpperCase())
    .maybeSingle();
  if (!session) return fail("No operation found for that join code.", 404);
  if (new Date(session.expires_at) < new Date()) return fail("This operation has expired.", 410);
  if (["approved", "cancelled"].includes(session.status)) {
    return fail("This operation is already closed.", 409);
  }

  const { data: participant, error } = await db
    .from("participants")
    .insert({
      session_id: session.id,
      display_name: displayName,
      participant_type: "real",
      role: "member",
      presence_status: "online",
    })
    .select("id")
    .single();
  if (error) return fail(error.message, 500);

  const { error: prefsError } = await db.from("participant_preferences").insert({
    session_id: session.id,
    participant_id: participant.id,
    preferences: { likes: [], dislikes: [] },
    allergies,
    dietary_restrictions: diet ? [diet] : [],
  });
  if (prefsError) return fail(prefsError.message, 500);

  await db.from("operation_events").insert({
    session_id: session.id,
    event_type: "dinner.participant.joined",
    payload: { displayName },
    actor_id: participant.id,
  });

  return json(
    {
      sessionId: session.id,
      participantId: participant.id,
      realtimeToken: realtimeToken(session.id, participant.id),
    },
    201,
  );
}
