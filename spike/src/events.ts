import { eventType, staticSchema } from "inngest";

export type WorkRequest = { workId: string; prompt: string; to: string };
export type WorkRef = { workId: string };
export type ScheduledWork = WorkRef & { to: string; deliverAt: string };
export type SessionWork = { workId: string; sessionId: string; prompt: string };
export type SessionEdit = { sessionId: string; prompt: string };
export type ThrottledWork = WorkRef;
export type BulkSend = { workId: string; recipients: string[] };
export type Delivery = { workId: string; to: string };
export type PriorityWork = { workId: string; plan: "free" | "pro" };
export type WorkOpened = { workId: string; recipient: string };
export type ChildRequest = { workId: string; text: string };

export const workRequested = eventType("spike/work.requested", {
  schema: staticSchema<WorkRequest>(),
});
export const moderatedRequested = eventType("spike/moderated.requested", {
  schema: staticSchema<WorkRequest>(),
});
export const childInvoked = eventType("spike/child.invoked", {
  schema: staticSchema<ChildRequest>(),
});
export const parentRequested = eventType("spike/parent.requested", {
  schema: staticSchema<WorkRequest>(),
});
export const approvalRequested = eventType("spike/approval.requested", {
  schema: staticSchema<WorkRequest>(),
});
export const workApproved = eventType("spike/approved", {
  schema: staticSchema<WorkRef>(),
});
export const workScheduled = eventType("spike/scheduled", {
  schema: staticSchema<ScheduledWork>(),
});
export const workDeleted = eventType("spike/deleted", {
  schema: staticSchema<WorkRef>(),
});
export const sessionWorkRequested = eventType("spike/session.work", {
  schema: staticSchema<SessionWork>(),
});
export const throttledRequested = eventType("spike/throttled.requested", {
  schema: staticSchema<ThrottledWork>(),
});
export const workEdited = eventType("spike/edited", {
  schema: staticSchema<SessionEdit>(),
});
export const bulkSendRequested = eventType("spike/bulk.send", {
  schema: staticSchema<BulkSend>(),
});
export const deliveryRequested = eventType("spike/delivery.requested", {
  schema: staticSchema<Delivery>(),
});
export const priorityWorkRequested = eventType("spike/priority.work", {
  schema: staticSchema<PriorityWork>(),
});
export const workOpened = eventType("spike/opened", {
  schema: staticSchema<WorkOpened>(),
});
export const scoredRequested = eventType("spike/scored.requested", {
  schema: staticSchema<WorkRef>(),
});
