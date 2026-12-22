import { z } from "zod";
import { adminClient } from "@/lib/db/admin";
import { fail, getSession, json } from "@/lib/api/helpers";

const voteSchema = z.object({
  proposalId: z.string().uuid(),
  vote: z.enum(["approve", "reject", "abstain"]),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession(id);
  if (!session) return fail("Dinner operation not found.", 404);
  if (session.status !== "voting") return fail("Voting is not open.");
  const parsed = voteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Invalid vote payload.");

  const db = adminClient();
  await db
    .from("votes")
    .delete()
    .eq("proposal_id", parsed.data.proposalId)
    .eq("participant_id", session.captain_participant_id);
  const { error } = await db.from("votes").insert({
    session_id: id,
    proposal_id: parsed.data.proposalId,
    participant_id: session.captain_participant_id,
    vote: parsed.data.vote,
  });
  if (error) return fail(error.message, 500);
  return json({ ok: true });
}
