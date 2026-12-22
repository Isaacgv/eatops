import { z } from "zod";
import { inngest } from "@/lib/inngest/client";
import { approvalBlocker } from "@/lib/inngest/shared";
import { bumpVersion, fail, getSession, json, requireParticipant } from "@/lib/api/helpers";

const approveSchema = z.object({
  proposalId: z.string().uuid(),
  expectedVersion: z.number().int().min(1),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession(id);
  if (!session) return fail("Dinner operation not found.", 404);
  const me = await requireParticipant(id, req);
  if (!me) return fail("Not a participant of this operation.", 403);
  if (me.role !== "captain") return fail("Only the Dinner Captain can approve the final recipe.", 403);
  if (session.status !== "voted") return fail("Close the voting before approving a recipe.");
  const parsed = approveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Invalid approval payload.");
  const blocker = await approvalBlocker(id, parsed.data.proposalId);
  if (blocker) return fail(blocker, 409);
  if (!(await bumpVersion(id, parsed.data.expectedVersion))) {
    return fail("Version conflict: another participant changed the operation. Refresh and retry.", 409);
  }

  await inngest.send({
    name: "dinner.approval.requested",
    data: { sessionId: id, proposalId: parsed.data.proposalId, participantId: me.id },
  });
  return json({ ok: true });
}
