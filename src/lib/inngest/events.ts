import { eventType, staticSchema } from "inngest";

export type SessionRef = { sessionId: string };
export type EvaluationRef = SessionRef & { reason: string; urgent?: boolean };
export type RecipeProposed = SessionRef & { reason: string };
export type ChangeRef = SessionRef & { reason: string };
export type VotingOpened = SessionRef & { deadline: string };
export type VotingClosed = SessionRef & { closedBy: "captain" | "deadline" };
export type FeedbackSubmitted = SessionRef & {
  helpful: boolean;
  runId: string;
  experiment: { experimentName: string; variant: string };
};
export type VoteRequested = SessionRef & { participantId: string; proposalId: string };
export type VoteSubmitted = VoteRequested & { vote: "approve" | "reject" | "abstain" };
export type VotingTallied = SessionRef & { proposalId: string; outcome: string };
export type ApprovalRequested = SessionRef & { proposalId: string; participantId: string };
export type RecipeApproved = SessionRef & { proposalId: string };
export type NotificationRequested = SessionRef & { participantId: string };
export type TelemetryRecorded = SessionRef & { kind: string };
export type DemoRequested = SessionRef & {
  scenario: "normal-dinner" | "allergy-detected" | "last-minute-changes";
  captainId: string;
};
export type InspectionInput = {
  sessionId: string;
  recipeId: string;
  recipeName: string;
  allergens: string[];
  declaredAllergies: string[];
  vegetarian: boolean;
  diets: string[];
  totalMinutes: number;
  timeLimitMinutes: number;
  estimatedCost: number;
  budgetLimit: number;
};

export const sessionCreated = eventType("dinner.session.created", {
  schema: staticSchema<SessionRef>(),
});
export const sessionCancelled = eventType("dinner.session.cancelled", {
  schema: staticSchema<SessionRef>(),
});
export const evaluationRequested = eventType("dinner.recipe.evaluation.requested", {
  schema: staticSchema<EvaluationRef>(),
});
export const ingredientAdded = eventType("dinner.ingredient.added", {
  schema: staticSchema<ChangeRef>(),
});
export const ingredientRemoved = eventType("dinner.ingredient.removed", {
  schema: staticSchema<ChangeRef>(),
});
export const preferencesUpdated = eventType("dinner.preferences.updated", {
  schema: staticSchema<ChangeRef>(),
});
export const recipeProposed = eventType("dinner.recipe.proposed", {
  schema: staticSchema<RecipeProposed>(),
});
export const votingOpened = eventType("dinner.voting.opened", {
  schema: staticSchema<VotingOpened>(),
});
export const voteRequested = eventType("dinner.vote.requested", {
  schema: staticSchema<VoteRequested>(),
});
export const voteSubmitted = eventType("dinner.vote.submitted", {
  schema: staticSchema<VoteSubmitted>(),
});
export const votingClosed = eventType("dinner.voting.closed", {
  schema: staticSchema<VotingClosed>(),
});
export const votingInterrupted = eventType("dinner.voting.interrupted", {
  schema: staticSchema<SessionRef>(),
});
export const votingTallied = eventType("dinner.voting.tallied", {
  schema: staticSchema<VotingTallied>(),
});
export const approvalRequested = eventType("dinner.approval.requested", {
  schema: staticSchema<ApprovalRequested>(),
});
export const recipeApproved = eventType("dinner.recipe.approved", {
  schema: staticSchema<RecipeApproved>(),
});
export const notificationRequested = eventType("dinner.notification.requested", {
  schema: staticSchema<NotificationRequested>(),
});
export const telemetryRecorded = eventType("dinner.telemetry.recorded", {
  schema: staticSchema<TelemetryRecorded>(),
});
export const feedbackSubmitted = eventType("dinner.feedback.submitted", {
  schema: staticSchema<FeedbackSubmitted>(),
});
export const demoRequested = eventType("dinner.demo.requested", {
  schema: staticSchema<DemoRequested>(),
});
export const expiryRequested = eventType("dinner.expiry.requested", {
  schema: staticSchema<Record<string, never>>(),
});
export const inspectionInvoked = eventType("dinner.inspection.invoked", {
  schema: staticSchema<InspectionInput>(),
});
