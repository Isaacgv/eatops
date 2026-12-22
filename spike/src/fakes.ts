// Deterministic fake services: no API keys, no network. Every call is recorded
// in the ledger with a timestamp so runs can be verified from the outside.

export type LedgerEntry = { at: string; service: string; detail: string };

export const ledger: LedgerEntry[] = [];

function record(service: string, detail: string): void {
  ledger.push({ at: new Date().toISOString(), service, detail });
  console.log(`[fake:${service}] ${detail}`);
}

const imageAttempts = new Map<string, number>();

export function writeText(data: { prompt: string }): { text: string } {
  const text = `Text generated for: "${data.prompt}"`;
  record("ai", text);
  return { text };
}

export function renderImage(opts: { workId?: string; text: string }): { url: string } {
  // workId starting with "flaky" fails on the first attempt: proves retries + memoization.
  const workId = opts.workId ?? "";
  if (workId.startsWith("flaky")) {
    const attempts = (imageAttempts.get(workId) ?? 0) + 1;
    imageAttempts.set(workId, attempts);
    if (attempts === 1) {
      record("image", `forced failure for ${workId} (attempt 1)`);
      throw new Error("image service hiccup");
    }
  }
  const url = `https://fake.images/${encodeURIComponent(opts.text.slice(0, 24))}.png`;
  record("image", url);
  return { url };
}

export function deliver(data: { to: string; workId?: string }): { delivered: true } {
  record("mail", `delivered to ${data.to} (${data.workId ?? "no-id"})`);
  return { delivered: true };
}

export function checkContent(prompt: string): { ok: boolean; reason?: string } {
  const ok = !/spam|odio/i.test(prompt);
  record("moderation", ok ? "approved" : "rejected");
  return ok ? { ok } : { ok, reason: "content not allowed" };
}

export function notifySender(workId: string, message: string): void {
  record("notify", `sender notified for ${workId}: ${message}`);
}

export function insertRows(table: string, rows: unknown[]): { inserted: number } {
  record("db", `${rows.length} rows inserted into ${table}`);
  return { inserted: rows.length };
}

export function slowWork(label: string, ms: number): { label: string; ms: number } {
  record("work", `${label} started (${ms} ms)`);
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // busy wait: keeps the step genuinely running so concurrency/priority are observable
  }
  record("work", `${label} finished`);
  return { label, ms };
}

export function cronTick(): { tick: true } {
  record("cron", "scheduled tick executed");
  return { tick: true };
}
