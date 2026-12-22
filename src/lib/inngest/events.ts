import { eventType, staticSchema } from "inngest";

export type SessionRef = { sessionId: string };
export type EvaluationRef = SessionRef & { reason: string };
export type VotingOpened = SessionRef & { deadline: string };
export type VoteRequested = SessionRef & { participantId: string; proposalId: string };
export type VoteSubmitted = VoteRequested & { vote: "approve" | "reject" | "abstain" };
export type ApprovalRequested = SessionRef & { proposalId: string; participantId: string };
export type RecipeApproved = SessionRef & { proposalId: string };

export const sessionCreated = eventType("dinner.session.created", {
  schema: staticSchema<SessionRef>(),
});
export const evaluationRequested = eventType("dinner.recipe.evaluation.requested", {
  schema: staticSchema<EvaluationRef>(),
});
export const recipeProposed = eventType("dinner.recipe.proposed", {
  schema: staticSchema<SessionRef>(),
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
  schema: staticSchema<SessionRef>(),
});
export const votingInterrupted = eventType("dinner.voting.interrupted", {
  schema: staticSchema<SessionRef>(),
});
export const approvalRequested = eventType("dinner.approval.requested", {
  schema: staticSchema<ApprovalRequested>(),
});
export const recipeApproved = eventType("dinner.recipe.approved", {
  schema: staticSchema<RecipeApproved>(),
});
