import { createHmac } from "node:crypto";

const b64 = (d: Buffer) => Buffer.from(d).toString("base64url");

// Short-lived anon JWT carrying the session claim used by RLS and Realtime.
// Header-based RLS does not reach PostgREST in this stack; claims do (Fase 0 finding).
export function realtimeToken(sessionId: string, participantId: string): string {
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!secret) throw new Error("SUPABASE_JWT_SECRET missing");
  const now = Math.floor(Date.now() / 1000);
  const header = b64(Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = b64(
    Buffer.from(
      JSON.stringify({
        role: "anon",
        session_id: sessionId,
        participant_id: participantId,
        iss: "supabase",
        iat: now,
        exp: now + 24 * 3600,
      }),
    ),
  );
  const sig = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${sig}`;
}
