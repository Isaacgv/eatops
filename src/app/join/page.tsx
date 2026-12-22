"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { storeParticipant } from "@/lib/client/session";

const ALLERGENS = ["gluten", "dairy", "egg", "fish", "shellfish", "nuts", "soy"] as const;

function JoinForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [joinCode, setJoinCode] = useState(params.get("code") ?? "");
  const [displayName, setDisplayName] = useState("");
  const [diet, setDiet] = useState<"" | "vegetarian" | "vegan">("");
  const [allergies, setAllergies] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function join() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/join", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        joinCode,
        displayName,
        diet: diet === "" ? undefined : diet,
        allergies,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Could not join the operation.");
      setBusy(false);
      return;
    }
    storeParticipant(data.sessionId, {
      participantId: data.participantId,
      realtimeToken: data.realtimeToken,
    });
    router.push(`/dinner/${data.sessionId}`);
  }

  return (
    <main className="landing">
      <p className="kicker">Department of Domestic Operations</p>
      <h1>Join a dinner operation</h1>
      <section className="card setup">
        <div className="setup-grid">
          <label>
            Join code
            <input value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())} placeholder="A1B2C3" />
          </label>
          <label>
            Your alias
            <input value={displayName} maxLength={40} onChange={(e) => setDisplayName(e.target.value)} placeholder="Sam" />
          </label>
          <label>
            Diet
            <select value={diet} onChange={(e) => setDiet(e.target.value as typeof diet)}>
              <option value="">No restriction</option>
              <option value="vegetarian">Vegetarian</option>
              <option value="vegan">Vegan</option>
            </select>
          </label>
        </div>
        <fieldset className="allergy-field">
          <legend>Allergies (critical — never voted away)</legend>
          {ALLERGENS.map((a) => (
            <label key={a} className="check">
              <input
                type="checkbox"
                checked={allergies.includes(a)}
                onChange={(e) =>
                  setAllergies(e.target.checked ? [...allergies, a] : allergies.filter((x) => x !== a))
                }
              />
              {a}
            </label>
          ))}
        </fieldset>
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button className="primary" onClick={join} disabled={busy || !joinCode.trim() || !displayName.trim()}>
            {busy ? "Joining…" : "Join operation"}
          </button>
        </div>
      </section>
    </main>
  );
}

export default function JoinPage() {
  return (
    <Suspense fallback={<main className="landing">Loading…</main>}>
      <JoinForm />
    </Suspense>
  );
}
