import { z } from "zod";
import { adminClient } from "@/lib/db/admin";
import { bumpVersion, fail, getSession, json, requireParticipant } from "@/lib/api/helpers";

const voteSchema = z.object({
  proposalId: z.string().uuid(),
  vote: z.enum(["approve", "reject", "abstain"]),
  expectedVersion: z.number().int().min(1),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession(id);
  if (!session) return fail("Dinner operation not found.", 404);
  const me = await requireParticipant(id, req.headers.get("x-participant-id"));
  if (!me) return fail("Not a participant of this operation.", 403);
  if (session.status !== "voting") return fail("Voting is not open.");
  const parsed = voteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Invalid vote payload.");
  if (!(await bumpVersion(id, parsed.data.expectedVersion))) {
    return fail("Version conflict: another participant changed the operation. Refresh and retry.", 409);
  }

  const db = adminClient();
  const { data: proposal } = await db
    .from("recipe_proposals")
    .select("id")
    .eq("id", parsed.data.proposalId)
    .eq("session_id", id)
    .eq("status", "proposed")
    .maybeSingle();
  if (!proposal) return fail("That proposal is not part of this operation.");

  await db
    .from("votes")
    .delete()
    .eq("proposal_id", parsed.data.proposalId)
    .eq("participant_id", me.id);
  const { error } = await db.from("votes").insert({
    session_id: id,
    proposal_id: parsed.data.proposalId,
    participant_id: me.id,
    vote: parsed.data.vote,
  });
  if (error) return fail(error.message, 500);
  return json({ ok: true });
}
