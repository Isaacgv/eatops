import { adminClient } from "@/lib/db/admin";
import { inngest } from "@/lib/inngest/client";
import { recordEvent } from "@/lib/inngest/shared";
import { fail, json, requireParticipant } from "@/lib/api/helpers";

// Captain-only. The event cancels every run still working on this operation (concept 5).
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireParticipant(id, req);
  if (!me) return fail("Not a participant of this operation.", 403);
  if (me.role !== "captain") return fail("Only the Dinner Captain can cancel the operation.", 403);

  const db = adminClient();
  const { data, error } = await db
    .from("dinner_sessions")
    .update({ status: "cancelled" })
    .eq("id", id)
    .not("status", "in", "(approved,cancelled)")
    .select("id");
  if (error) return fail(error.message, 500);
  if (!data || data.length === 0) return fail("This operation is already closed.", 409);

  await recordEvent(id, "dinner.session.cancelled", { reason: "captain" }, me.id);
  await inngest.send({ name: "dinner.session.cancelled", data: { sessionId: id } });
  return json({ ok: true });
}
