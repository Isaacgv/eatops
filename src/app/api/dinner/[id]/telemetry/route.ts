import { z } from "zod";
import { inngest } from "@/lib/inngest/client";
import { fail, json, requireParticipant } from "@/lib/api/helpers";

const telemetrySchema = z.object({
  kind: z.enum(["proposal.viewed", "certificate.viewed", "score.explained"]),
});

// Small usage events; record-telemetry batches them into one write (concept 11).
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireParticipant(id, req.headers.get("x-participant-id"));
  if (!me) return fail("Not a participant of this operation.", 403);
  const parsed = telemetrySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Invalid telemetry payload.");
  await inngest.send({
    name: "dinner.telemetry.recorded",
    data: { sessionId: id, kind: parsed.data.kind },
  });
  return json({ ok: true });
}
