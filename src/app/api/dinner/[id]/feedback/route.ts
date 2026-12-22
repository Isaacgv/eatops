import { z } from "zod";
import { adminClient } from "@/lib/db/admin";
import { inngest } from "@/lib/inngest/client";
import { fail, json, requireParticipant } from "@/lib/api/helpers";

const feedbackSchema = z.object({ helpful: z.boolean() });

// One verdict per participant on the approved recipe; sending it again replaces it.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireParticipant(id, req);
  if (!me) return fail("Not a participant of this operation.", 403);
  const parsed = feedbackSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Invalid feedback payload.");
  const { helpful } = parsed.data;

  const db = adminClient();
  const { data: decision } = await db
    .from("decisions")
    .select("proposal_id, recipe_proposals(evaluation_details)")
    .eq("session_id", id)
    .maybeSingle();
  if (!decision) return fail("Feedback opens once a recipe is approved.", 409);
  const details = (decision.recipe_proposals as unknown as {
    evaluation_details: { runId?: string; experiment?: { experimentName: string; variant: string } };
  }).evaluation_details;
  if (!details.runId || !details.experiment) return fail("This recipe predates engine experiments.", 409);

  const { error } = await db.from("evaluations").upsert(
    {
      session_id: id,
      proposal_id: decision.proposal_id,
      participant_id: me.id,
      run_id: details.runId,
      evaluation_type: "user-feedback",
      score: helpful ? 1 : 0,
      reason: helpful ? "would cook it again" : "would not cook it again",
    },
    { onConflict: "participant_id,evaluation_type" },
  );
  if (error) return fail(error.message, 500);
  await inngest.send({
    name: "dinner.feedback.submitted",
    data: { sessionId: id, helpful, runId: details.runId, experiment: details.experiment },
  });
  return json({ ok: true });
}
