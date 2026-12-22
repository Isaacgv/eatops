import { z } from "zod";
import { inngest } from "@/lib/inngest/client";
import { fail, getSession, json } from "@/lib/api/helpers";

const approveSchema = z.object({ proposalId: z.string().uuid() });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession(id);
  if (!session) return fail("Dinner operation not found.", 404);
  if (session.status !== "voted") return fail("Close the voting before approving a recipe.");
  const parsed = approveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Invalid approval payload.");

  await inngest.send({
    name: "dinner.approval.requested",
    data: { sessionId: id, proposalId: parsed.data.proposalId, participantId: session.captain_participant_id },
  });
  return json({ ok: true });
}
