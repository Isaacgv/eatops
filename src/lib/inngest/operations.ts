import { NonRetriableError } from "inngest";
import { adminClient } from "../db/admin";
import { loadCatalog } from "../catalog/load";
import { inngest } from "./client";
import { recordDepartment, recordEvent, recordRun } from "./shared";
import {
  demoRequested,
  evaluationRequested,
  expiryRequested,
  feedbackSubmitted,
  ingredientAdded,
  ingredientRemoved,
  inspectionInvoked,
  notificationRequested,
  preferencesUpdated,
  recipeProposed,
  sessionCancelled,
  telemetryRecorded,
  votingClosed,
  votingOpened,
  votingTallied,
  approvalRequested,
  recipeApproved,
} from "./events";

const catalog = loadCatalog();

// Concept 3 + 2: independent safety inspection with its own retries; fail-fast on a
// declared allergen. onFailure raises a visible incident for the Control Tower.
export const inspectSafety = inngest.createFunction(
  {
    id: "inspect-safety",
    triggers: [inspectionInvoked],
    retries: 3,
    onFailure: async ({ event, error, step }) => {
      const original = event.data.event.data;
      const failedRunId = event.data.run_id;
      await step.run("record-incident", async () => {
        await recordEvent(original.sessionId, "dinner.incident.raised", {
          department: "food-safety",
          recipeId: original.recipeId,
          recipeName: original.recipeName,
          reason: error.message,
        });
        await recordDepartment(original.sessionId, "Food Safety Department", "blocked", `${original.recipeName}: ${error.message}`);
        await recordRun(original.sessionId, failedRunId, "inspect-safety", "failed", { recipeId: original.recipeId, reason: error.message });
      });
    },
  },
  async ({ event, step, runId }) => {
    const d = event.data;
    await step.run("record-start", async () => {
      await recordRun(d.sessionId, runId, "inspect-safety", "running");
      await recordDepartment(d.sessionId, "Food Safety Department", "running", `checking ${d.recipeName}`);
    });
    const out = await step.run("check-safety", () => {
      const hit = d.allergens.filter((a) => d.declaredAllergies.includes(a));
      if (hit.length > 0) {
        throw new NonRetriableError(`Declared allergen present: ${hit.join(", ")}`);
      }
      if (d.diets.includes("vegetarian") && !d.vegetarian) {
        throw new NonRetriableError("Meat conflicts with a declared vegetarian diet");
      }
      if (d.diets.includes("vegan") && (!d.vegetarian || d.allergens.some((a) => a === "dairy" || a === "egg"))) {
        throw new NonRetriableError("Animal products conflict with a declared vegan diet");
      }
      return { ok: true, recipeId: d.recipeId };
    });
    await step.run("record-end", async () => {
      await recordDepartment(d.sessionId, "Food Safety Department", "completed", `${d.recipeName} cleared`);
      await recordRun(d.sessionId, runId, "inspect-safety", "completed", { recipeId: d.recipeId });
    });
    return out;
  },
);

// Concept 3 + 7: time inspection, throttled like a rate-limited provider.
export const inspectTime = inngest.createFunction(
  {
    id: "inspect-time",
    triggers: [inspectionInvoked],
    retries: 3,
    throttle: { limit: 10, period: "10s", burst: 10 },
  },
  async ({ event, step, runId }) => {
    const d = event.data;
    await step.run("record-start", async () => {
      await recordRun(d.sessionId, runId, "inspect-time", "running");
      await recordDepartment(d.sessionId, "Time Management Office", "running", `checking ${d.recipeName}`);
    });
    const out = await step.run("check-time", () => ({
      ok: d.totalMinutes <= d.timeLimitMinutes,
      recipeId: d.recipeId,
      marginMinutes: d.timeLimitMinutes - d.totalMinutes,
    }));
    await step.run("record-end", async () => {
      await recordDepartment(d.sessionId, "Time Management Office", "completed", `${d.recipeName}: ${out.marginMinutes} min margin`);
      await recordRun(d.sessionId, runId, "inspect-time", "completed", { recipeId: d.recipeId, ok: out.ok });
    });
    return out;
  },
);

// Concept 3 + 7: budget inspection, throttled.
export const inspectBudget = inngest.createFunction(
  {
    id: "inspect-budget",
    triggers: [inspectionInvoked],
    retries: 3,
    throttle: { limit: 10, period: "10s", burst: 10 },
  },
  async ({ event, step, runId }) => {
    const d = event.data;
    await step.run("record-start", async () => {
      await recordRun(d.sessionId, runId, "inspect-budget", "running");
      await recordDepartment(d.sessionId, "Budget Control", "running", `checking ${d.recipeName}`);
    });
    const out = await step.run("check-budget", () => ({
      ok: d.estimatedCost <= d.budgetLimit,
      recipeId: d.recipeId,
      overBy: Math.max(0, d.estimatedCost - d.budgetLimit),
    }));
    await step.run("record-end", async () => {
      await recordDepartment(d.sessionId, "Budget Control", out.ok ? "completed" : "blocked", `${d.recipeName}: ${out.ok ? "within budget" : `over by ${out.overBy} EUR`}`);
      await recordRun(d.sessionId, runId, "inspect-budget", "completed", { recipeId: d.recipeId, ok: out.ok });
    });
    return out;
  },
);

// Concept 8: group bursts of ingredient/preference changes into one re-evaluation.
export const scheduleReevaluation = inngest.createFunction(
  {
    id: "schedule-reevaluation",
    triggers: [ingredientAdded, ingredientRemoved, preferencesUpdated],
    debounce: { key: "event.data.sessionId", period: "3s" },
  },
  async ({ event, step }) => {
    const { sessionId, reason } = event.data;
    const urgent = await step.run("read-priority", async () => {
      const db = adminClient();
      const { data: session } = await db.from("dinner_sessions").select("mode, urgent").eq("id", sessionId).single();
      return session?.mode === "demo" || session?.urgent === true;
    });
    await step.sendEvent("request-reevaluation", evaluationRequested.create({ sessionId, reason, urgent }));
  },
);

// Concept 9: one notification event per real participant; each delivery is its own run.
export const notifyParticipants = inngest.createFunction(
  { id: "notify-participants", triggers: [recipeProposed] },
  async ({ event, step }) => {
    const sessionId = event.data.sessionId;
    const realIds = await step.run("list-real-participants", async () => {
      const db = adminClient();
      const { data: reals, error } = await db
        .from("participants")
        .select("id")
        .eq("session_id", sessionId)
        .eq("participant_type", "real");
      if (error) throw new Error(error.message);
      return (reals ?? []).map((p) => p.id as string);
    });
    await step.sendEvent(
      "fan-out",
      realIds.map((participantId) => notificationRequested.create({ sessionId, participantId })),
    );
    return { notified: realIds.length };
  },
);

export const deliverNotification = inngest.createFunction(
  { id: "deliver-notification", triggers: [notificationRequested] },
  async ({ event, step }) =>
    step.run("deliver", () =>
      recordEvent(
        event.data.sessionId,
        "dinner.notification.delivered",
        { participantId: event.data.participantId, channel: "in-app" },
        event.data.participantId,
      ),
    ),
);

// Concept 5: hourly cron expires stale sessions; also triggerable on demand for tests.
export const expireSessions = inngest.createFunction(
  { id: "expire-sessions", triggers: [{ cron: "TZ=UTC 0 * * * *" }, expiryRequested] },
  async ({ step }) => {
    const expired = await step.run("find-expired", async () => {
      const db = adminClient();
      const { data, error } = await db
        .from("dinner_sessions")
        .select("id")
        .lt("expires_at", new Date().toISOString())
        .not("status", "in", "(approved,cancelled)");
      if (error) throw new Error(error.message);
      return (data ?? []).map((s) => s.id as string);
    });
    await step.run("expire", async () => {
      const db = adminClient();
      for (const id of expired) {
        await db.from("dinner_sessions").update({ status: "cancelled" }).eq("id", id);
        await recordEvent(id, "dinner.session.cancelled", { reason: "expired" });
      }
    });
    if (expired.length > 0) {
      await step.sendEvent("publish-cancellations", expired.map((sessionId) => sessionCancelled.create({ sessionId })));
    }
    return { expired: expired.length };
  },
);

// Cancelled runs stop without executing any more code, so Inngest's own system event is the
// only way to keep the Technical Proof in step with them.
export const recordCancellation = inngest.createFunction(
  { id: "record-cancellation", triggers: [{ event: "inngest/function.cancelled" }] },
  async ({ event, step }) =>
    step.run("mark-cancelled", async () => {
      const db = adminClient();
      const { error } = await db
        .from("workflow_runs")
        .update({ status: "cancelled", finished_at: new Date().toISOString() })
        .eq("inngest_run_id", (event.data as { run_id: string }).run_id)
        .eq("status", "running");
      if (error) throw new Error(error.message);
    }),
);

// Concept 12: attach the user's verdict to the run and engine variant that produced the recipe.
export const scoreFeedback = inngest.createFunction(
  { id: "score-feedback", triggers: [feedbackSubmitted] },
  async ({ event, step }) => {
    const { runId, experiment, helpful } = event.data;
    await step.run("score-variant", () =>
      inngest.score.experiment({ experiment, runId, name: "user-feedback", value: helpful }),
    );
    return { runId, variant: experiment.variant, helpful };
  },
);

// Concept 11: batch small telemetry events into one write per session.
export const recordTelemetry = inngest.createFunction(
  {
    id: "record-telemetry",
    triggers: [telemetryRecorded],
    batchEvents: { maxSize: 5, timeout: "5s" },
  },
  async ({ events, step }) =>
    step.run("insert-batch", async () => {
      const bySession = new Map<string, string[]>();
      for (const e of events) {
        const kinds = bySession.get(e.data.sessionId) ?? [];
        kinds.push(e.data.kind);
        bySession.set(e.data.sessionId, kinds);
      }
      for (const [sessionId, kinds] of bySession) {
        await recordEvent(sessionId, "dinner.telemetry.batch", { count: kinds.length, kinds });
      }
      return { processed: events.length };
    }),
);

const DEMO_KITS: Record<string, [string, number][]> = {
  "normal-dinner": [
    ["spaghetti", 400], ["canned-tomato", 600], ["onion", 1], ["garlic", 4],
    ["olive-oil", 40], ["parmesan", 40], ["basil", 8],
  ],
  "allergy-detected": [
    ["spaghetti", 400], ["basil", 80], ["pine-nuts", 60], ["parmesan", 80],
    ["olive-oil", 80], ["garlic", 2],
  ],
  "last-minute-changes": [
    ["spaghetti", 400], ["canned-tomato", 600], ["olive-oil", 40],
  ],
};

// Workflow F: drive a reproducible demo with real events and durable waits.
export const startDemoScenario = inngest.createFunction(
  {
    id: "start-demo-scenario",
    triggers: [demoRequested],
    retries: 1,
    cancelOn: [{ event: sessionCancelled, match: "data.sessionId" }],
  },
  async ({ event, step }) => {
    const { sessionId, scenario, captainId } = event.data;

    async function stock(kit: [string, number][], reason: string) {
      const db = adminClient();
      const rows = kit.map(([ingredientId, quantity]) => {
        const def = catalog.ingredients[ingredientId];
        return {
          session_id: sessionId,
          ingredient_id: ingredientId,
          name: def.name,
          quantity,
          unit: def.unit,
          added_by: captainId,
          status: "available",
        };
      });
      const { error } = await db.from("ingredients").insert(rows);
      if (error) throw new Error(error.message);
      await inngest.send({ name: "dinner.ingredient.added", data: { sessionId, reason } });
    }

    // Wait for the evaluation triggered by our own change. The initial evaluation must be
    // ignored even when it already saw the stocked fridge: the debounced one still follows
    // and would supersede the proposal being voted on.
    async function waitForGoodProposals(label: string) {
      for (let i = 0; i < 4; i++) {
        await step.waitForEvent(`wait-proposals-${label}-${i}`, {
          event: recipeProposed,
          if: "async.data.sessionId == event.data.sessionId && async.data.reason != 'initial'",
          timeout: "2m",
        });
        const ok = await step.run(`verify-proposals-${label}-${i}`, async () => {
          const db = adminClient();
          const { data: session } = await db
            .from("dinner_sessions")
            .select("status")
            .eq("id", sessionId)
            .single();
          const { data: props } = await db
            .from("recipe_proposals")
            .select("score")
            .eq("session_id", sessionId)
            .eq("status", "proposed")
            .order("score", { ascending: false })
            .limit(1);
          return session?.status === "proposals_ready" && (props?.[0]?.score ?? 0) > 0.3;
        });
        if (ok) return;
      }
      throw new Error(`proposals never reflected the stocked fridge (${label})`);
    }

    await step.run("stock-fridge", () => stock(DEMO_KITS[scenario], `demo-${scenario}`));
    await waitForGoodProposals("initial");

    if (scenario === "allergy-detected") {
      await step.run("declare-allergy", async () => {
        const db = adminClient();
        const { data: sophie } = await db
          .from("participants")
          .select("id")
          .eq("session_id", sessionId)
          .eq("display_name", "Sophie")
          .eq("participant_type", "virtual")
          .single();
        if (!sophie) throw new Error("Sophie not seeded");
        await db
          .from("participant_preferences")
          .update({ allergies: ["nuts"] })
          .eq("session_id", sessionId)
          .eq("participant_id", sophie.id);
        await recordEvent(sessionId, "dinner.preferences.updated", { allergies: ["nuts"], participant: "Sophie" }, sophie.id);
        await inngest.send({ name: "dinner.preferences.updated", data: { sessionId, reason: "demo-allergy-declared" } });
      });
      await waitForGoodProposals("after-allergy");
      await step.run("stock-alternative", () =>
        stock([["canned-tomato", 600], ["onion", 1]], "demo-alternative"),
      );
      await waitForGoodProposals("alternative");
    }

    if (scenario === "last-minute-changes") {
      await step.run("burst-changes", async () => {
        for (const [ingredientId, quantity] of [["onion", 1], ["garlic", 4], ["parmesan", 40]] as [string, number][]) {
          await stock([[ingredientId, quantity]], "demo-burst");
          await new Promise((r) => setTimeout(r, 300));
        }
      });
      await waitForGoodProposals("after-burst");
    }

    const deadline = await step.run("set-deadline", () => new Date(Date.now() + 2 * 60 * 1000).toISOString());
    await step.sendEvent("open-voting", votingOpened.create({ sessionId, deadline }));
    await step.sleep("let-virtuals-vote", "6s");
    await step.sendEvent("close-voting", votingClosed.create({ sessionId, closedBy: "captain" }));
    const tallied = await step.waitForEvent("wait-for-tally", {
      event: votingTallied,
      match: "data.sessionId",
      timeout: "2m",
    });
    if (!tallied || tallied.data.outcome === "rejected") {
      throw new Error(`demo voting did not produce an approvable recipe (${scenario})`);
    }
    await step.sendEvent(
      "approve",
      approvalRequested.create({ sessionId, proposalId: tallied.data.proposalId, participantId: captainId }),
    );
    const approved = await step.waitForEvent("wait-for-approved", {
      event: recipeApproved,
      match: "data.sessionId",
      timeout: "2m",
    });

    return { sessionId, scenario, completed: approved !== null };
  },
);

export const operations = [
  inspectSafety,
  inspectTime,
  inspectBudget,
  scheduleReevaluation,
  notifyParticipants,
  deliverNotification,
  expireSessions,
  recordCancellation,
  scoreFeedback,
  recordTelemetry,
  startDemoScenario,
];
