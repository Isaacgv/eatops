import { z } from "zod";
import { adminClient } from "@/lib/db/admin";
import { allergenEnum } from "@/lib/catalog/schema";
import {
  bumpVersion,
  emitChange,
  fail,
  getSession,
  interruptVoting,
  json,
  requireParticipant,
} from "@/lib/api/helpers";

const preferencesSchema = z.object({
  diet: z.enum(["vegetarian", "vegan"]).nullable().default(null),
  allergies: z.array(allergenEnum).default([]),
  likes: z.array(z.string()).default([]),
  dislikes: z.array(z.string()).default([]),
  expectedVersion: z.number().int().min(1),
});

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession(id);
  if (!session) return fail("Dinner operation not found.", 404);
  const me = await requireParticipant(id, req.headers.get("x-participant-id"));
  if (!me) return fail("Not a participant of this operation.", 403);
  if (["approved", "cancelled"].includes(session.status)) return fail("This operation is closed.");
  const parsed = preferencesSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Invalid preferences payload.");
  if (!(await bumpVersion(id, parsed.data.expectedVersion))) {
    return fail("Version conflict: another participant changed the operation. Refresh and retry.", 409);
  }

  const db = adminClient();
  const { error } = await db
    .from("participant_preferences")
    .update({
      preferences: { likes: parsed.data.likes, dislikes: parsed.data.dislikes },
      allergies: parsed.data.allergies,
      dietary_restrictions: parsed.data.diet ? [parsed.data.diet] : [],
    })
    .eq("session_id", id)
    .eq("participant_id", me.id);
  if (error) return fail(error.message, 500);

  await db.from("operation_events").insert({
    session_id: id,
    event_type: "dinner.preferences.updated",
    payload: { diet: parsed.data.diet, allergies: parsed.data.allergies },
    actor_id: me.id,
  });
  if (session.status === "voting") {
    await interruptVoting(id, `preferences changed by ${me.display_name}`, me.id);
  }
  await emitChange(id, "dinner.preferences.updated", "preferences-updated");
  return json({ ok: true });
}
