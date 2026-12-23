import { createHash } from "node:crypto";
import { experiment, NonRetriableError } from "inngest";
import { adminClient } from "../db/admin";
import { loadCatalog } from "../catalog/load";
import { evaluateCatalog } from "../engine";
import { VIRTUAL_PROFILES, virtualVote } from "../domain/profiles";
import { inngest } from "./client";
import {
  approvalBlocker,
  isClosed,
  loadConstraints,
  recordDepartment,
  recordEvent,
  recordRun,
  setStatus,
} from "./shared";
import { inspectBudget, inspectSafety, inspectTime } from "./operations";
import {
  approvalRequested,
  evaluationRequested,
  recipeApproved,
  recipeProposed,
  sessionCancelled,
  sessionCreated,
  voteRequested,
  votingClosed,
  votingInterrupted,
  votingOpened,
  votingTallied,
} from "./events";

const catalog = loadCatalog();

// Every write lives inside step.run: code outside steps runs again each time Inngest
// resumes the function, which would duplicate events.

// Workflow A (minimal): the API persists session + captain synchronously; this run
// seeds the virtual participants and kicks off the first evaluation.
export const createDinner = inngest.createFunction(
  { id: "create-dinner", triggers: [sessionCreated] },
  async ({ event, step, runId }) => {
    const sessionId = event.data.sessionId;
    await step.run("record-start", () => recordRun(sessionId, runId, "create-dinner", "running"));
    await step.run("seed-virtual-participants", async () => {
      const db = adminClient();
      // Idempotency: a retry must not duplicate the virtual participants.
      const { count } = await db
        .from("participants")
        .select("id", { count: "exact", head: true })
        .eq("session_id", sessionId)
        .eq("participant_type", "virtual");
      if ((count ?? 0) >= VIRTUAL_PROFILES.length) return;
      for (const profile of VIRTUAL_PROFILES) {
        const { data: profileRow, error: profileError } = await db
          .from("participant_profiles")
          .insert({
            name: profile.name,
            preferences: { likes: profile.likes, dislikes: profile.dislikes },
            restrictions: profile.diet ? [profile.diet] : [],
            budget_sensitivity: profile.budgetSensitivity,
            time_sensitivity: profile.timeSensitivity,
            voting_policy: { policy: profile.votingPolicy },
          })
          .select("id")
          .single();
        if (profileError) throw new Error(profileError.message);
        const { data: participant, error: participantError } = await db
          .from("participants")
          .insert({
            session_id: sessionId,
            display_name: profile.name,
            participant_type: "virtual",
            role: "member",
            profile_id: profileRow.id,
            presence_status: "simulated",
          })
          .select("id")
          .single();
        if (participantError) throw new Error(participantError.message);
        const { error: prefsError } = await db.from("participant_preferences").insert({
          session_id: sessionId,
          participant_id: participant.id,
          preferences: { likes: profile.likes, dislikes: profile.dislikes },
          allergies: [],
          dietary_restrictions: profile.diet ? [profile.diet] : [],
        });
        if (prefsError) throw new Error(prefsError.message);
      }
      await recordEvent(sessionId, "dinner.participants.seeded", { count: VIRTUAL_PROFILES.length });
    });
    await step.sendEvent("request-evaluation", evaluationRequested.create({ sessionId, reason: "initial" }));
    await step.run("record-end", () =>
      recordRun(sessionId, runId, "create-dinner", "completed", { seeded: VIRTUAL_PROFILES.length }),
    );
    return { seeded: VIRTUAL_PROFILES.length };
  },
);

// Workflow C (minimal): snapshot -> deterministic engine -> persist proposals -> publish.
export const evaluateRecipes = inngest.createFunction(
  {
    id: "evaluate-recipes",
    triggers: [evaluationRequested],
    concurrency: [{ limit: 5 }, { key: "event.data.sessionId", limit: 1 }],
    throttle: { limit: 30, period: "1m" },
    priority: { run: "event.data.urgent == true ? 120 : 0" },
    cancelOn: [{ event: sessionCancelled, match: "data.sessionId" }],
  },
  async ({ event, step, group, runId, attempt }) => {
    const sessionId = event.data.sessionId;
    await step.run("record-start", () =>
      recordRun(sessionId, runId, "evaluate-recipes", "running", { attempt, reason: event.data.reason }),
    );

    const snapshot = await step.run("snapshot-session", async () => {
      if (await isClosed(sessionId)) return null;
      const db = adminClient();
      const { data: session, error: sessionError } = await db
        .from("dinner_sessions")
        .select("engine_variant, version, status")
        .eq("id", sessionId)
        .single();
      if (sessionError) throw new Error(sessionError.message);
      const { data: ingredients, error: ingredientsError } = await db
        .from("ingredients")
        .select("ingredient_id, quantity")
        .eq("session_id", sessionId)
        .eq("status", "available");
      if (ingredientsError) throw new Error(ingredientsError.message);
      const variant = session.engine_variant as "A" | "B";
      const inventory = (ingredients ?? [])
        .map((i) => ({ ingredientId: i.ingredient_id as string, quantity: Number(i.quantity) }))
        .sort((a, b) => a.ingredientId.localeCompare(b.ingredientId) || a.quantity - b.quantity);
      const constraints = await loadConstraints(sessionId);
      constraints.preferences.sort((a, b) => a.participantId.localeCompare(b.participantId));

      // Slow edits queue several evaluations, and the last ones may find nothing new. The
      // engine is deterministic, so equal inputs keep the proposals people may be voting on.
      const inputHash = createHash("sha256").update(JSON.stringify({ variant, inventory, constraints })).digest("hex");
      const { data: current, error: currentError } = await db
        .from("recipe_proposals")
        .select("id")
        .eq("session_id", sessionId)
        .eq("status", "proposed")
        .eq("evaluation_details->>inputHash", inputHash)
        .limit(1);
      if (currentError) throw new Error(currentError.message);
      const unchanged = (current ?? []).length > 0;
      if (unchanged) {
        if (session.status === "evaluating") await setStatus(sessionId, "proposals_ready");
      } else {
        await setStatus(sessionId, "evaluating");
        await recordDepartment(sessionId, "Ingredient Intelligence", "completed", `${inventory.length} ingredients validated`);
      }
      return { variant, version: session.version as number, inventory, constraints, inputHash, unchanged };
    });

    if (!snapshot) {
      await step.run("record-skipped", () =>
        recordRun(sessionId, runId, "evaluate-recipes", "completed", { attempt, skipped: "operation closed" }),
      );
      return { proposals: 0 };
    }
    if (snapshot.unchanged) {
      await step.sendEvent("publish-unchanged", recipeProposed.create({ sessionId, reason: event.data.reason }));
      await step.run("record-unchanged", () =>
        recordRun(sessionId, runId, "evaluate-recipes", "completed", { attempt, skipped: "inputs unchanged" }),
      );
      return { proposals: 0 };
    }

    // Concept 12: the two weightings run as an official experiment. The variant belongs to
    // the session, so every evaluation of the same dinner uses the same one.
    const runEngine = (variant: "A" | "B") => () =>
      step.run(`run-engine-${variant}`, async () => {
        await recordDepartment(sessionId, "Recipe Selection Bureau", "running", "scoring candidates");
        return evaluateCatalog(catalog, snapshot.inventory, snapshot.constraints, variant);
      });
    const { result, experimentRef } = await group.experiment("engine-weighting", {
      variants: { A: runEngine("A"), B: runEngine("B") },
      select: experiment.custom(() => snapshot.variant),
    });
    const proposedCount = result.proposals.filter((p) => p.status === "proposed").length;
    const top = result.proposals.find((p) => p.status === "proposed");
    const blockedCount = result.proposals.filter((p) => p.status === "blocked").length;
    const subsCount = result.proposals.reduce((n, p) => n + p.substitutionsApplied.length, 0);
    await step.run("record-selection", async () => {
      await recordDepartment(sessionId, "Recipe Selection Bureau", "completed", `${proposedCount} proposed, ${blockedCount} blocked`);
      await recordDepartment(sessionId, "Preference Affairs", "completed", "preferences applied to scoring");
      await recordDepartment(sessionId, "Substitution Authority", "completed", `${subsCount} substitutions applied`);
      await recordDepartment(sessionId, "Nutrition Committee", "completed", top ? `${top.recipeName}: about ${top.nutrition.kcal} kcal per serving` : "no proposal to estimate");
    });

    // Concept 12: register deterministic evaluations through the official scoring API.
    await step.score("eval-safety", { name: "safety-compliance", value: blockedCount === 0 });
    await step.score("eval-ingredient-match", {
      name: "ingredient-match",
      value: top?.scoreBreakdown.ingredientMatch ?? 0,
    });
    await step.run("record-evaluations", async () => {
      const db = adminClient();
      const rows = [
        { evaluation_type: "safety-compliance", score: blockedCount === 0 ? 1 : 0, reason: `${blockedCount} recipes blocked by critical restrictions` },
        { evaluation_type: "recipe-completeness", score: proposedCount > 0 ? 1 : 0, reason: `${proposedCount} cookable proposals` },
      ].map((r) => ({ session_id: sessionId, run_id: runId, ...r }));
      await db.from("evaluations").insert(rows);
    });

    // Concepts 3 + 7: independent inspections as invoked functions with their own
    // retries and throttle. A safety failure drops that candidate; the child's
    // onFailure raises the visible incident.
    const candidates = result.proposals.filter((p) => p.status === "proposed").slice(0, 3);
    const declaredAllergies = [...new Set(snapshot.constraints.preferences.flatMap((p) => p.allergies))];
    const diets = snapshot.constraints.preferences.flatMap((p) => (p.diet ? [p.diet] : []));
    // Recipes that were on the table and just became unsafe (e.g. an allergy declared after
    // the first evaluation) also go through the inspection, which rejects them on record.
    const newlyBlocked = await step.run("find-newly-blocked", async () => {
      const db = adminClient();
      const { data, error } = await db
        .from("recipe_proposals")
        .select("recipe_id")
        .eq("session_id", sessionId)
        .eq("status", "proposed");
      if (error) throw new Error(error.message);
      const previous = new Set((data ?? []).map((r) => r.recipe_id));
      return result.proposals.filter((p) => p.status === "blocked" && previous.has(p.recipeId)).map((p) => p.recipeId);
    });
    const safetyPassed: string[] = [];
    const inspect = async (p: (typeof result.proposals)[number]) => {
      const input = {
        sessionId,
        recipeId: p.recipeId,
        recipeName: p.recipeName,
        allergens: p.allergens,
        declaredAllergies,
        vegetarian: p.vegetarian,
        diets,
        totalMinutes: p.totalMinutes,
        timeLimitMinutes: snapshot.constraints.timeLimitMinutes,
        estimatedCost: p.estimatedCost,
        budgetLimit: snapshot.constraints.budgetLimit,
      };
      const safety = step
        .invoke(`safety-${p.recipeId}`, { function: inspectSafety, data: input })
        .then(() => safetyPassed.push(p.recipeId))
        .catch(() => {
          // incident already recorded by inspect-safety onFailure
        });
      if (p.status === "blocked") return safety;
      await Promise.all([
        safety,
        step.invoke(`time-${p.recipeId}`, { function: inspectTime, data: input }),
        step.invoke(`budget-${p.recipeId}`, { function: inspectBudget, data: input }),
      ]);
    };
    // The inspections are independent, so they run in parallel. The top candidate goes last:
    // the departments end up reporting on it.
    const [topCandidate, ...others] = candidates;
    await Promise.all([...result.proposals.filter((x) => newlyBlocked.includes(x.recipeId)), ...others].map(inspect));
    if (topCandidate) await inspect(topCandidate);

    await step.run("persist-proposals", async () => {
      if (await isClosed(sessionId)) return;
      const db = adminClient();
      // Keep history: previous proposals become superseded instead of being deleted,
      // so invalidated votes remain traceable to the proposal they were cast on.
      const { error: supersedeError } = await db
        .from("recipe_proposals")
        .update({ status: "superseded" })
        .eq("session_id", sessionId)
        .eq("status", "proposed");
      if (supersedeError) throw new Error(supersedeError.message);
      const best = result.proposals
        .filter((p) => p.status === "proposed")
        .slice(0, 5)
        .filter((p) => !candidates.some((c) => c.recipeId === p.recipeId) || safetyPassed.includes(p.recipeId));
      const rows = best.map((p) => {
        const recipe = catalog.recipes.find((r) => r.id === p.recipeId)!;
        return {
          session_id: sessionId,
          recipe_id: p.recipeId,
          catalog_version: result.catalogVersion,
          algorithm_version: result.algorithmVersion,
          score: p.score,
          evaluation_details: {
            ...p,
            category: recipe.category,
            description: recipe.description,
            difficulty: recipe.difficulty,
            steps: recipe.steps,
            runId,
            inputHash: snapshot.inputHash,
            experiment: experimentRef,
          },
          missing_ingredients: p.missing,
          substitutions: p.substitutionsApplied,
          status: p.status,
        };
      });
      if (rows.length > 0) {
        const { error } = await db.from("recipe_proposals").insert(rows);
        if (error) throw new Error(error.message);
      }
      // If the operation changed while this run was computing, another evaluation is already
      // on its way: stay in "evaluating" so nobody votes on outdated proposals.
      const { data: current, error: currentError } = await db
        .from("dinner_sessions")
        .select("version")
        .eq("id", sessionId)
        .single();
      if (currentError) throw new Error(currentError.message);
      if (current.version === snapshot.version) await setStatus(sessionId, "proposals_ready");
      await recordEvent(sessionId, "dinner.recipe.proposed", {
        count: rows.length,
        top: rows.map((r) => r.recipe_id),
        variant: result.variant,
      });
    });

    await step.sendEvent("publish", recipeProposed.create({ sessionId, reason: event.data.reason }));

    await step.run("record-end", () =>
      recordRun(sessionId, runId, "evaluate-recipes", "completed", { attempt, proposals: proposedCount }),
    );
    return { proposals: proposedCount };
  },
);

// Workflow D: fan-out virtual votes, wait for the captain to close, tally.
// A substantial change during voting interrupts the run via cancelOn (concept 5).
export const runVoting = inngest.createFunction(
  {
    id: "run-voting",
    triggers: [votingOpened],
    cancelOn: [
      { event: votingInterrupted, match: "data.sessionId" },
      { event: sessionCancelled, match: "data.sessionId" },
    ],
  },
  async ({ event, step, runId }) => {
    const sessionId = event.data.sessionId;
    await step.run("record-start", () => recordRun(sessionId, runId, "run-voting", "running"));
    const topProposalId = await step.run("open-voting", async () => {
      const db = adminClient();
      const { data, error } = await db
        .from("recipe_proposals")
        .select("id")
        .eq("session_id", sessionId)
        .eq("status", "proposed")
        .order("score", { ascending: false })
        .limit(1)
        .single();
      if (error) throw new Error(error.message);
      await setStatus(sessionId, "voting");
      await recordDepartment(sessionId, "Democratic Review Board", "running", "voting open");
      await recordEvent(sessionId, "dinner.voting.opened", {
        proposalId: data.id,
        deadline: event.data.deadline,
      });
      return data.id as string;
    });

    const virtualIds = await step.run("list-virtual-voters", async () => {
      const db = adminClient();
      const { data: virtuals, error } = await db
        .from("participants")
        .select("id")
        .eq("session_id", sessionId)
        .eq("participant_type", "virtual");
      if (error) throw new Error(error.message);
      return (virtuals ?? []).map((p) => p.id as string);
    });
    // Concept 9: one event, and therefore one independent run, per virtual participant.
    await step.sendEvent(
      "fan-out-virtual-votes",
      virtualIds.map((participantId) => voteRequested.create({ sessionId, participantId, proposalId: topProposalId })),
    );

    const closed = await step.waitForEvent("wait-for-close", {
      event: votingClosed,
      match: "data.sessionId",
      // Safety net only: voting-deadline closes the vote on time.
      timeout: "10m",
    });

    const outcome = await step.run("tally-votes", async () => {
      const db = adminClient();
      const { data: session, error: sessionError } = await db
        .from("dinner_sessions")
        .select("status")
        .eq("id", sessionId)
        .single();
      if (sessionError) throw new Error(sessionError.message);
      if (session.status !== "voting") {
        await recordEvent(sessionId, "dinner.voting.superseded", { proposalId: topProposalId });
        return null;
      }
      const { data: votes, error } = await db
        .from("votes")
        .select("vote")
        .eq("session_id", sessionId)
        .eq("proposal_id", topProposalId)
        .is("invalidated_at", null);
      if (error) throw new Error(error.message);
      const tally = { approve: 0, reject: 0, abstain: 0 };
      for (const v of votes ?? []) tally[v.vote as keyof typeof tally] += 1;
      const outcome =
        tally.approve > tally.reject ? "approved" : tally.reject > tally.approve ? "rejected" : "tie";
      if (outcome === "rejected") {
        // Drop the rejected recipe so the captain can open voting on the next candidate.
        const { error: rejectError } = await db
          .from("recipe_proposals")
          .update({ status: "rejected" })
          .eq("id", topProposalId);
        if (rejectError) throw new Error(rejectError.message);
      }
      await setStatus(sessionId, outcome === "rejected" ? "proposals_ready" : "voted");
      await recordEvent(sessionId, "dinner.voting.tallied", {
        ...tally,
        outcome,
        closedBy: closed?.data.closedBy ?? "deadline",
        proposalId: topProposalId,
      });
      await recordDepartment(sessionId, "Democratic Review Board", "completed", `result: ${outcome}`);
      return outcome;
    });
    if (outcome) {
      await step.sendEvent("publish-tally", votingTallied.create({ sessionId, proposalId: topProposalId, outcome }));
    }

    await step.run("record-end", () =>
      recordRun(sessionId, runId, "run-voting", "completed", { proposalId: topProposalId }),
    );
    return { proposalId: topProposalId };
  },
);

// Concept 5: deliver on a date. Sleeps until the persisted deadline and closes the vote,
// unless the captain closes it first or the voting is interrupted.
export const votingDeadline = inngest.createFunction(
  {
    id: "voting-deadline",
    triggers: [votingOpened],
    cancelOn: [
      {
        event: votingClosed,
        if: "async.data.sessionId == event.data.sessionId && async.data.closedBy == 'captain'",
      },
      { event: votingInterrupted, match: "data.sessionId" },
      { event: sessionCancelled, match: "data.sessionId" },
    ],
  },
  async ({ event, step, runId }) => {
    const { sessionId, deadline } = event.data;
    await step.run("record-start", () => recordRun(sessionId, runId, "voting-deadline", "running", { deadline }));
    await step.sleepUntil("wait-for-deadline", new Date(deadline));
    await step.sendEvent("close-voting", votingClosed.create({ sessionId, closedBy: "deadline" }));
    await step.run("record-end", () => recordRun(sessionId, runId, "voting-deadline", "completed", { deadline }));
    return { closed: true };
  },
);

export const castVirtualVote = inngest.createFunction(
  { id: "cast-virtual-vote", triggers: [voteRequested] },
  async ({ event, step, runId }) => {
    const { sessionId, participantId, proposalId } = event.data;
    await step.run("record-start", () => recordRun(sessionId, runId, "cast-virtual-vote", "running"));
    await step.run("cast-vote", async () => {
      const db = adminClient();
      const { data: participant, error: participantError } = await db
        .from("participants")
        .select("profile_id, participant_profiles(voting_policy)")
        .eq("id", participantId)
        .single();
      if (participantError) throw new Error(participantError.message);
      const { data: proposal, error: proposalError } = await db
        .from("recipe_proposals")
        .select("evaluation_details")
        .eq("id", proposalId)
        .single();
      if (proposalError) throw new Error(proposalError.message);
      const { data: session, error: sessionError } = await db
        .from("dinner_sessions")
        .select("budget_limit, time_limit_minutes")
        .eq("id", sessionId)
        .single();
      if (sessionError) throw new Error(sessionError.message);

      const policy = (participant.participant_profiles as unknown as { voting_policy: { policy: string } })
        .voting_policy.policy as Parameters<typeof virtualVote>[0];
      const details = proposal.evaluation_details as Parameters<typeof virtualVote>[1];
      const vote = virtualVote(policy, details, {
        budgetLimit: Number(session.budget_limit),
        timeLimitMinutes: session.time_limit_minutes,
      });

      const { data: existing } = await db
        .from("votes")
        .select("id")
        .eq("proposal_id", proposalId)
        .eq("participant_id", participantId)
        .maybeSingle();
      if (!existing) {
        const { error } = await db.from("votes").insert({
          session_id: sessionId,
          proposal_id: proposalId,
          participant_id: participantId,
          vote,
        });
        if (error) throw new Error(error.message);
      }
      await recordEvent(sessionId, "dinner.vote.submitted", { participantId, proposalId, vote }, participantId);
    });
    await step.run("record-end", () =>
      recordRun(sessionId, runId, "cast-virtual-vote", "completed", { participantId, proposalId }),
    );
    return { voted: true };
  },
);

// Workflow E (minimal): authority -> safety revalidation -> decision -> certificate.
export const finalApproval = inngest.createFunction(
  {
    id: "final-approval",
    triggers: [approvalRequested],
    onFailure: async ({ event, error, step }) => {
      const { sessionId, proposalId } = event.data.event.data;
      const failedRunId = event.data.run_id;
      await step.run("record-failure", async () => {
        await recordRun(sessionId, failedRunId, "final-approval", "failed", { proposalId, reason: error.message });
        await recordDepartment(sessionId, "Executive Approval", "failed", error.message);
        await recordEvent(sessionId, "dinner.approval.failed", { proposalId, reason: error.message });
      });
    },
  },
  async ({ event, step, runId }) => {
    const { sessionId, proposalId, participantId } = event.data;
    await step.run("record-start", () => recordRun(sessionId, runId, "final-approval", "running"));
    await step.run("verify-authority", async () => {
      await recordDepartment(sessionId, "Executive Approval", "running", "verifying captain authority");
      const db = adminClient();
      const { data: session, error } = await db
        .from("dinner_sessions")
        .select("captain_participant_id")
        .eq("id", sessionId)
        .single();
      if (error) throw new Error(error.message);
      if (session.captain_participant_id !== participantId) {
        throw new NonRetriableError("Only the Dinner Captain can approve the final recipe.");
      }
      await recordDepartment(sessionId, "Executive Approval", "completed", "captain authority verified");
    });

    await step.run("check-vote-result", async () => {
      const blocker = await approvalBlocker(sessionId, proposalId);
      if (blocker) throw new NonRetriableError(blocker);
    });

    const proposal = await step.run("revalidate-critical", async () => {
      const db = adminClient();
      const { data: proposal, error } = await db
        .from("recipe_proposals")
        .select("recipe_id, evaluation_details")
        .eq("id", proposalId)
        .single();
      if (error) throw new Error(error.message);
      const constraints = await loadConstraints(sessionId);
      const { data: ingredients, error: ingredientsError } = await db
        .from("ingredients")
        .select("ingredient_id, quantity")
        .eq("session_id", sessionId)
        .eq("status", "available");
      if (ingredientsError) throw new Error(ingredientsError.message);
      const result = evaluateCatalog(
        catalog,
        (ingredients ?? []).map((i) => ({ ingredientId: i.ingredient_id, quantity: Number(i.quantity) })),
        constraints,
      );
      const fresh = result.proposals.find((p) => p.recipeId === proposal.recipe_id);
      if (!fresh || fresh.status === "blocked") {
        await recordDepartment(sessionId, "Quality Assurance", "failed", "safety revalidation failed");
        throw new NonRetriableError("Safety revalidation failed: recipe is blocked by a critical restriction.");
      }
      await recordDepartment(sessionId, "Quality Assurance", "completed", "recipe revalidated against critical restrictions");
      return proposal;
    });

    await step.run("persist-decision", async () => {
      const db = adminClient();
      const { data: existing } = await db
        .from("decisions")
        .select("id")
        .eq("session_id", sessionId)
        .maybeSingle();
      if (!existing) {
        const { error } = await db.from("decisions").insert({
          session_id: sessionId,
          proposal_id: proposalId,
          decision: "approved",
          decided_by: participantId,
        });
        if (error) throw new Error(error.message);
      }
      await setStatus(sessionId, "approved");
    });

    await step.run("issue-certificate", async () => {
      const details = proposal.evaluation_details as { recipeName: string };
      const certificateId = createHash("sha256")
        .update(`${sessionId}:${proposalId}`)
        .digest("hex")
        .slice(0, 12)
        .toUpperCase();
      await recordDepartment(sessionId, "Certificate Office", "completed", `certificate ${certificateId} issued`);
      await recordEvent(
        sessionId,
        "dinner.certificate.issued",
        {
          certificateId,
          recipeName: details.recipeName,
          proposalId,
          checks: ["authority-verified", "vote-verified", "safety-revalidated", "decision-recorded"],
          issuedAt: new Date().toISOString(),
        },
        participantId,
      );
    });

    await step.sendEvent("close-operation", recipeApproved.create({ sessionId, proposalId }));

    await step.run("record-end", () =>
      recordRun(sessionId, runId, "final-approval", "completed", { proposalId }),
    );
    return { approved: true };
  },
);

export const coreFunctions = [createDinner, evaluateRecipes, runVoting, votingDeadline, castVirtualVote, finalApproval];
