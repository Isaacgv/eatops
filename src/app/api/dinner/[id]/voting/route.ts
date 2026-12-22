import { z } from "zod";
import { inngest } from "@/lib/inngest/client";
import { fail, getSession, json } from "@/lib/api/helpers";

const votingSchema = z.object({ action: z.enum(["open", "close"]) });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession(id);
  if (!session) return fail("Dinner operation not found.", 404);
  const parsed = votingSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Invalid voting action.");

  if (parsed.data.action === "open") {
    if (session.status !== "proposals_ready") return fail("Voting can open only when proposals are ready.");
    await inngest.send({
      name: "dinner.voting.opened",
      data: { sessionId: id, deadline: new Date(Date.now() + 2 * 60 * 1000).toISOString() },
    });
    return json({ ok: true });
  }
  if (session.status !== "voting") return fail("Voting is not open.");
  await inngest.send({ name: "dinner.voting.closed", data: { sessionId: id } });
  return json({ ok: true });
}
