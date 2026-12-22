import { Inngest } from "inngest";
import { scoreMiddleware } from "inngest/experimental";

// Concept 12: official scoring middleware. step.score() registers deterministic
// evaluations; visible results require Inngest Cloud (deferred to Fase 6).
export const inngest = new Inngest({ id: "eatops", middleware: [scoreMiddleware()] });
