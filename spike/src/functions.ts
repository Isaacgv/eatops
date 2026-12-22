import { NonRetriableError } from "inngest";
import { inngest } from "./client.js";
import {
  approvalRequested,
  bulkSendRequested,
  childInvoked,
  deliveryRequested,
  moderatedRequested,
  parentRequested,
  priorityWorkRequested,
  scoredRequested,
  sessionWorkRequested,
  throttledRequested,
  workApproved,
  workDeleted,
  workEdited,
  workOpened,
  workRequested,
  workScheduled,
} from "./events.js";
import {
  checkContent,
  cronTick,
  deliver,
  insertRows,
  notifySender,
  renderImage,
  slowWork,
  writeText,
} from "./fakes.js";

// Concept 1 (Day 01): durable steps + memoization. On retry, completed steps are not re-run.
export const spikeDurable = inngest.createFunction(
  { id: "spike-durable", triggers: [workRequested] },
  async ({ event, step }) => {
    const text = await step.run("write-text", () => writeText({ prompt: event.data.prompt }));
    const image = await step.run("render-image", () =>
      renderImage({ workId: event.data.workId, text: text.text }),
    );
    await step.run("deliver", () => deliver({ to: event.data.to, workId: event.data.workId }));
    return { text: text.text, image: image.url };
  },
);

// Concept 2 (Day 02): fail fast. NonRetriableError stops retries; onFailure notifies.
export const spikeModerated = inngest.createFunction(
  {
    id: "spike-moderated",
    triggers: [moderatedRequested],
    onFailure: async ({ event, error, step }) => {
      const original = event.data.event.data;
      await step.run("notify-sender", () => notifySender(original.workId, error.message));
    },
  },
  async ({ event, step }) => {
    await step.run("moderate", () => {
      const verdict = checkContent(event.data.prompt);
      if (!verdict.ok) throw new NonRetriableError(`Rejected: ${verdict.reason}`);
    });
    const text = await step.run("write-text", () => writeText({ prompt: event.data.prompt }));
    await step.run("deliver", () => deliver({ to: event.data.to, workId: event.data.workId }));
    return { text: text.text };
  },
);

// Concept 3 (Day 03): split the work. The child is its own function with its own retries,
// invoked by reference (v4: never a string id).
export const spikeChild = inngest.createFunction(
  { id: "spike-child", triggers: [childInvoked], retries: 4 },
  async ({ event, step }) =>
    step.run("render", () => renderImage({ workId: event.data.workId, text: event.data.text })),
);

export const spikeParent = inngest.createFunction(
  { id: "spike-parent", triggers: [parentRequested] },
  async ({ event, step }) => {
    const text = await step.run("write-text", () => writeText({ prompt: event.data.prompt }));
    const image = await step.invoke("call-child", {
      function: spikeChild,
      data: { workId: event.data.workId, text: text.text },
    });
    return { text: text.text, image };
  },
);

// Concept 4 (Day 04): wait for a human. Resumes on spike/approved, or expires (null) after 30 s.
export const spikeApproval = inngest.createFunction(
  { id: "spike-approval", triggers: [approvalRequested] },
  async ({ event, step }) => {
    const text = await step.run("write-text", () => writeText({ prompt: event.data.prompt }));
    const approval = await step.waitForEvent("wait-for-approval", {
      event: workApproved,
      match: "data.workId",
      timeout: "30s",
    });
    if (approval === null) {
      return { status: "expired", workId: event.data.workId };
    }
    await step.run("deliver", () => deliver({ to: event.data.to, workId: event.data.workId }));
    return { status: "delivered", text: text.text };
  },
);

// Concept 5 (Day 05): sleepUntil + cancelOn.
export const spikeSchedule = inngest.createFunction(
  {
    id: "spike-schedule",
    triggers: [workScheduled],
    cancelOn: [{ event: workDeleted, match: "data.workId" }],
  },
  async ({ event, step }) => {
    await step.sleepUntil("wait-for-delivery-date", event.data.deliverAt);
    await step.run("deliver", () => deliver({ to: event.data.to, workId: event.data.workId }));
  },
);

// Concept 5 (Day 05): cron trigger. Ticks every minute while the app is registered.
export const spikeCron = inngest.createFunction(
  { id: "spike-cron", triggers: [{ cron: "TZ=UTC * * * * *" }] },
  async ({ step }) => step.run("tick", () => cronTick()),
);

// Concept 6 (Day 06): per-key concurrency. One lane per sessionId plus a global cap.
export const spikePerSession = inngest.createFunction(
  {
    id: "spike-per-session",
    triggers: [sessionWorkRequested],
    concurrency: [{ limit: 5 }, { key: "event.data.sessionId", limit: 1 }],
  },
  async ({ event, step }) =>
    step.run("do-work", () => slowWork(`${event.data.workId} (session ${event.data.sessionId})`, 1500)),
);

// Concept 7 (Day 07): throttle. At most 2 runs start per 10 s; retries give waiting room.
export const spikeThrottled = inngest.createFunction(
  {
    id: "spike-throttled",
    triggers: [throttledRequested],
    throttle: { limit: 2, period: "10s" },
    retries: 10,
  },
  async ({ event, step }) =>
    step.run("throttled-work", () => slowWork(`throttled ${event.data.workId}`, 200)),
);

// Concept 8 (Day 08): debounce. One run per sessionId after 3 quiet seconds, using the last event.
export const spikeDebounce = inngest.createFunction(
  {
    id: "spike-debounce",
    triggers: [workEdited],
    debounce: { key: "event.data.sessionId", period: "3s" },
  },
  async ({ event, step }) =>
    step.run("write-preview", () => writeText({ prompt: event.data.prompt })),
);

// Concept 9 (Day 09): fan-out. One event per recipient; each delivery is an independent run.
export const spikeFanout = inngest.createFunction(
  { id: "spike-fanout", triggers: [bulkSendRequested] },
  async ({ event, step }) => {
    const deliveries = event.data.recipients.map((to) =>
      deliveryRequested.create({ workId: event.data.workId, to }),
    );
    await step.sendEvent("fan-out", deliveries);
    return { queued: deliveries.length };
  },
);

export const spikeDeliver = inngest.createFunction(
  { id: "spike-deliver", triggers: [deliveryRequested] },
  async ({ event, step }) =>
    step.run("deliver", () => deliver({ to: event.data.to, workId: event.data.workId })),
);

// Concept 10 (Day 10): priority. With concurrency 1, pro runs jump ahead of queued free runs.
export const spikePriority = inngest.createFunction(
  {
    id: "spike-priority",
    triggers: [priorityWorkRequested],
    concurrency: { limit: 1 },
    priority: { run: "event.data.plan == 'pro' ? 120 : 0" },
  },
  async ({ event, step }) =>
    step.run("do-work", () => slowWork(`priority ${event.data.workId} (${event.data.plan})`, 2000)),
);

// Concept 11 (Day 11): batching. Up to 5 events (or 5 s) handled in a single write.
export const spikeBatch = inngest.createFunction(
  {
    id: "spike-batch",
    triggers: [workOpened],
    batchEvents: { maxSize: 5, timeout: "5s" },
  },
  async ({ events, step }) =>
    step.run("insert-opens", () => insertRows("work_opens", events.map((e) => e.data))),
);

// Concept 12 (Day 12): official scoring API via scoreMiddleware. Durable score write;
// visible results require Inngest Cloud (deferred to Fase 6).
export const spikeScored = inngest.createFunction(
  { id: "spike-scored", triggers: [scoredRequested] },
  async ({ event, step }) => {
    const text = await step.run("write-text", () => writeText({ prompt: event.data.workId }));
    await step.score("record-score", { name: "safety-compliance", value: true });
    return { text: text.text, scored: true };
  },
);

export const functions = [
  spikeDurable,
  spikeModerated,
  spikeChild,
  spikeParent,
  spikeApproval,
  spikeSchedule,
  spikeCron,
  spikePerSession,
  spikeThrottled,
  spikeDebounce,
  spikeFanout,
  spikeDeliver,
  spikePriority,
  spikeBatch,
  spikeScored,
];
