"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function Home() {
  const router = useRouter();
  const [captainName, setCaptainName] = useState("You");
  const [servings, setServings] = useState(4);
  const [timeLimitMinutes, setTimeLimitMinutes] = useState(60);
  const [budgetLimit, setBudgetLimit] = useState(20);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function startSolo() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/dinner", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ captainName, servings, timeLimitMinutes, budgetLimit }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Could not create the dinner operation.");
      setBusy(false);
      return;
    }
    router.push(`/dinner/${data.sessionId}`);
  }

  return (
    <main className="landing">
      <p className="kicker">Department of Domestic Operations</p>
      <h1>EatOps</h1>
      <p className="tagline">
        You just want dinner. Unfortunately, 12 departments have to approve it.
      </p>

      <section className="card setup">
        <h2>File a dinner operation</h2>
        <div className="setup-grid">
          <label>
            Dinner Captain
            <input value={captainName} maxLength={40} onChange={(e) => setCaptainName(e.target.value)} />
          </label>
          <label>
            Servings
            <input type="number" min={1} max={12} value={servings} onChange={(e) => setServings(Number(e.target.value))} />
          </label>
          <label>
            Time available (min)
            <input type="number" min={10} max={240} step={5} value={timeLimitMinutes} onChange={(e) => setTimeLimitMinutes(Number(e.target.value))} />
          </label>
          <label>
            Budget (EUR)
            <input type="number" min={1} max={500} value={budgetLimit} onChange={(e) => setBudgetLimit(Number(e.target.value))} />
          </label>
        </div>
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button className="primary" onClick={startSolo} disabled={busy || !captainName.trim()}>
            {busy ? "Filing…" : "Try it yourself"}
          </button>
          <button disabled title="Arrives in Fase 3">Invite your friends</button>
          <button disabled title="Arrives in Fase 5">Explore a demo scenario</button>
        </div>
        <p className="fineprint">
          Solo Mode: three simulated participants (Marie, Lucas, Sophie) join automatically.
          No account, no invitations, no waiting.
        </p>
      </section>
    </main>
  );
}
