import { inngest } from "./client.js";

const scenarios = {
  durable: () =>
    inngest.send({
      name: "spike/work.requested",
      data: { workId: "work-1", prompt: "Normal dinner", to: "sam@example.com" },
    }),
  flaky: () =>
    inngest.send({
      name: "spike/work.requested",
      data: { workId: "flaky-1", prompt: "Work with a forced failure", to: "sam@example.com" },
    }),
  rejected: () =>
    inngest.send({
      name: "spike/moderated.requested",
      data: { workId: "work-spam", prompt: "spam spam", to: "sam@example.com" },
    }),
  invoke: () =>
    inngest.send({
      name: "spike/parent.requested",
      data: { workId: "work-invoke", prompt: "Parent invokes child", to: "sam@example.com" },
    }),
  approval: () =>
    inngest.send({
      name: "spike/approval.requested",
      data: { workId: "work-approval", prompt: "Waiting for approval", to: "sam@example.com" },
    }),
  approve: () => inngest.send({ name: "spike/approved", data: { workId: "work-approval" } }),
  "approval-expire": () =>
    inngest.send({
      name: "spike/approval.requested",
      data: { workId: "work-expire", prompt: "Will expire unapproved", to: "sam@example.com" },
    }),
  schedule: () =>
    inngest.send({
      name: "spike/scheduled",
      data: {
        workId: "work-scheduled",
        to: "sam@example.com",
        deliverAt: new Date(Date.now() + 15_000).toISOString(),
      },
    }),
  "schedule-cancel": () =>
    inngest.send({
      name: "spike/scheduled",
      data: {
        workId: "work-cancelled",
        to: "sam@example.com",
        deliverAt: new Date(Date.now() + 60_000).toISOString(),
      },
    }),
  delete: () => inngest.send({ name: "spike/deleted", data: { workId: "work-cancelled" } }),
  "per-session": async () => {
    const works = [
      { workId: "a1", sessionId: "session-a" },
      { workId: "a2", sessionId: "session-a" },
      { workId: "a3", sessionId: "session-a" },
      { workId: "b1", sessionId: "session-b" },
    ];
    for (const w of works) {
      await inngest.send({
        name: "spike/session.work",
        data: { ...w, prompt: `work ${w.workId}` },
      });
    }
  },
  throttled: async () => {
    for (let i = 1; i <= 4; i++) {
      await inngest.send({ name: "spike/throttled.requested", data: { workId: `thr-${i}` } });
    }
  },
  debounce: async () => {
    for (const prompt of ["Hello", "Hello Sam", "Hello Sam, final version"]) {
      await inngest.send({ name: "spike/edited", data: { sessionId: "session-edit", prompt } });
    }
  },
  fanout: () =>
    inngest.send({
      name: "spike/bulk.send",
      data: { workId: "work-bulk", recipients: ["a@example.com", "b@example.com", "c@example.com"] },
    }),
  priority: async () => {
    await inngest.send({ name: "spike/priority.work", data: { workId: "free-1", plan: "free" } });
    await new Promise((r) => setTimeout(r, 400));
    await inngest.send({ name: "spike/priority.work", data: { workId: "free-2", plan: "free" } });
    await inngest.send({ name: "spike/priority.work", data: { workId: "pro-1", plan: "pro" } });
  },
  batch: async () => {
    for (let i = 1; i <= 5; i++) {
      await inngest.send({
        name: "spike/opened",
        data: { workId: "work-bulk", recipient: `user-${i}@example.com` },
      });
    }
  },
  scored: () => inngest.send({ name: "spike/scored.requested", data: { workId: "work-scored" } }),
};

const name = process.argv[2];
const scenario = name ? scenarios[name as keyof typeof scenarios] : undefined;

if (!scenario) {
  console.log(`Available scenarios: ${Object.keys(scenarios).join(", ")}`);
  process.exit(name && name !== "list" ? 1 : 0);
}

await scenario();
console.log(`Scenario "${name}" sent. Watch the runs at http://localhost:8288`);
