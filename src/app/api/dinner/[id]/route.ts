import { adminClient } from "@/lib/db/admin";
import { fail, getSession, json } from "@/lib/api/helpers";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession(id);
  if (!session) return fail("Dinner operation not found.", 404);

  const db = adminClient();
  const [participants, ingredients, proposals, votes, decision, events] = await Promise.all([
    db.from("participants").select("id, display_name, participant_type, role, presence_status").eq("session_id", id),
    db.from("ingredients").select("id, ingredient_id, name, quantity, unit, status").eq("session_id", id).order("created_at"),
    db.from("recipe_proposals").select("*").eq("session_id", id).order("score", { ascending: false }),
    db.from("votes").select("proposal_id, participant_id, vote, invalidated_at").eq("session_id", id),
    db.from("decisions").select("*").eq("session_id", id).maybeSingle(),
    db.from("operation_events").select("event_type, payload, created_at").eq("session_id", id).order("created_at", { ascending: false }).limit(25),
  ]);

  const certificate = (events.data ?? []).find((e) => e.event_type === "dinner.certificate.issued");
  const tally = (events.data ?? []).find((e) => e.event_type === "dinner.voting.tallied");

  return json({
    session,
    participants: participants.data ?? [],
    ingredients: ingredients.data ?? [],
    proposals: proposals.data ?? [],
    votes: votes.data ?? [],
    decision: decision.data ?? null,
    certificate: certificate?.payload ?? null,
    tally: tally?.payload ?? null,
    events: (events.data ?? []).reverse(),
  });
}
