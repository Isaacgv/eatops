import { z } from "zod";
import { adminClient } from "@/lib/db/admin";
import { fail, json, requireParticipant } from "@/lib/api/helpers";

const presenceSchema = z.object({
  status: z.enum(["online", "offline"]).default("online"),
});

// Heartbeat: no version bump — presence must never conflict with real mutations.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireParticipant(id, req.headers.get("x-participant-id"));
  if (!me) return fail("Not a participant of this operation.", 403);
  const parsed = presenceSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Invalid presence payload.");

  const db = adminClient();
  const { error } = await db
    .from("participants")
    .update({ presence_status: parsed.data.status, last_seen_at: new Date().toISOString() })
    .eq("id", me.id);
  if (error) return fail(error.message, 500);
  return json({ ok: true });
}
