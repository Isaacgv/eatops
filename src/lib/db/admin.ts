import { createClient } from "@supabase/supabase-js";

// Server-only admin client. Real participant-scoped RLS policies arrive in Fase 3;
// until then every write goes through validated API routes and Inngest functions.
export function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase env vars missing");
  return createClient(url, key, { auth: { persistSession: false } });
}
