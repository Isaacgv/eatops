import { adminClient } from "@/lib/db/admin";
import { fail, getSession, json, requireParticipant } from "@/lib/api/helpers";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession(id);
  if (!session) return fail("Dinner operation not found.", 404);
  const me = await requireParticipant(id, req);
  if (!me) return fail("Not a participant of this operation.", 403);

  const db = adminClient();
  // Looked up on their own so a busy timeline can never push them out of the window.
  const latest = (type: string) =>
    db
      .from("operation_events")
      .select("event_type, payload, created_at")
      .eq("session_id", id)
      .eq("event_type", type)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
  const [participants, ingredients, proposals, votes, decision, events, myPrefs, certificate, tally, incident, invalidation, votingOpen, myFeedback] = await Promise.all([
    db.from("participants").select("id, display_name, participant_type, role, presence_status, last_seen_at").eq("session_id", id).order("joined_at").order("id"),
    db.from("ingredients").select("id, ingredient_id, name, quantity, unit, status").eq("session_id", id).order("created_at"),
    db.from("recipe_proposals").select("*").eq("session_id", id).eq("status", "proposed").order("score", { ascending: false }),
    db.from("votes").select("proposal_id, participant_id, vote, invalidated_at").eq("session_id", id),
    db.from("decisions").select("*").eq("session_id", id).maybeSingle(),
    db.from("operation_events").select("event_type, payload, created_at").eq("session_id", id).neq("event_type", "dinner.department.status").order("created_at", { ascending: false }).limit(50),
    db.from("participant_preferences").select("preferences, allergies, dietary_restrictions").eq("session_id", id).eq("participant_id", me.id).maybeSingle(),
    latest("dinner.certificate.issued"),
    latest("dinner.voting.tallied"),
    latest("dinner.incident.raised"),
    latest("dinner.votes.invalidated"),
    latest("dinner.voting.opened"),
    db.from("evaluations").select("score").eq("participant_id", me.id).eq("evaluation_type", "user-feedback").maybeSingle(),
  ]);

  const prefs = myPrefs.data;
  const likesDislikes = (prefs?.preferences ?? {}) as { likes?: string[]; dislikes?: string[] };
  const yourPreferences = {
    diet: ((prefs?.dietary_restrictions ?? []) as string[])[0] ?? null,
    allergies: (prefs?.allergies ?? []) as string[],
    likes: likesDislikes.likes ?? [],
    dislikes: likesDislikes.dislikes ?? [],
  };

  return json({
    session,
    you: me.id,
    participants: participants.data ?? [],
    ingredients: ingredients.data ?? [],
    proposals: proposals.data ?? [],
    votes: votes.data ?? [],
    decision: decision.data ?? null,
    certificate: certificate.data?.payload ?? null,
    tally: tally.data?.payload ?? null,
    incident: incident.data ?? null,
    lastInvalidation: invalidation.data ?? null,
    votingDeadline: (votingOpen.data?.payload as { deadline?: string } | undefined)?.deadline ?? null,
    yourFeedback: myFeedback.data ? Number(myFeedback.data.score) === 1 : null,
    events: (events.data ?? []).reverse(),
    yourPreferences,
  });
}
