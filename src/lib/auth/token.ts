import { createHmac, timingSafeEqual } from "node:crypto";

const b64 = (d: Buffer) => Buffer.from(d).toString("base64url");

// Longest session lifetime (multiplayer); session expiry itself is enforced by the API.
const TOKEN_TTL_SECONDS = 7 * 24 * 3600;

// Anon JWT carrying the session claim used by RLS and Realtime.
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
        exp: now + TOKEN_TTL_SECONDS,
      }),
    ),
  );
  const sig = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${sig}`;
}

// The same token authenticates API calls. Participant IDs are visible to everyone in the
// session, so they identify a participant but never prove who is calling.
export function participantFromToken(token: string, sessionId: string): string | null {
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!secret) throw new Error("SUPABASE_JWT_SECRET missing");
  const [header, payload, sig, ...rest] = token.split(".");
  if (!header || !payload || !sig || rest.length > 0) return null;
  const expected = createHmac("sha256", secret).update(`${header}.${payload}`).digest();
  const received = Buffer.from(sig, "base64url");
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof claims.exp !== "number" || claims.exp <= Date.now() / 1000) return null;
    if (claims.session_id !== sessionId || typeof claims.participant_id !== "string") return null;
    return claims.participant_id;
  } catch {
    return null;
  }
}
