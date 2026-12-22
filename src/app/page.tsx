"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { storeParticipant } from "@/lib/client/session";

export default function Home() {
  const router = useRouter();
  const [mode, setMode] = useState<"solo" | "multiplayer">("solo");
  const [captainName, setCaptainName] = useState("You");
  const [servings, setServings] = useState(4);
  const [timeLimitMinutes, setTimeLimitMinutes] = useState(60);
  const [budgetLimit, setBudgetLimit] = useState(20);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/dinner", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ captainName, servings, timeLimitMinutes, budgetLimit, mode }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Could not create the dinner operation.");
      setBusy(false);
      return;
    }
    storeParticipant(data.sessionId, {
      participantId: data.participantId,
      realtimeToken: data.realtimeToken,
    });
    router.push(`/dinner/${data.sessionId}`);
  }

  async function startDemo(scenario: string) {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/demo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scenario }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Could not start the demo scenario.");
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
      <h1>EatOps</h1>
      <p className="tagline">
        You just want dinner. Unfortunately, 12 departments have to approve it.
      </p>

      <section className="card setup">
        <h2>File a dinner operation</h2>
        <div className="mode-toggle">
          <button className={mode === "solo" ? "primary" : ""} onClick={() => setMode("solo")}>
            Solo
          </button>
          <button className={mode === "multiplayer" ? "primary" : ""} onClick={() => setMode("multiplayer")}>
            With friends
          </button>
        </div>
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
          <button className="primary" onClick={start} disabled={busy || !captainName.trim()}>
            {busy ? "Filing…" : mode === "solo" ? "Try it yourself" : "Create & invite friends"}
          </button>
          <Link href="/join"><button>Join with a code</button></Link>
        </div>
        <div className="actions">
          <button disabled={busy} onClick={() => startDemo("normal-dinner")}>Demo: Normal Dinner</button>
          <button disabled={busy} onClick={() => startDemo("allergy-detected")}>Demo: Allergy Detected</button>
          <button disabled={busy} onClick={() => startDemo("last-minute-changes")}>Demo: Last-minute Changes</button>
        </div>
        <p className="fineprint">
          {mode === "solo"
            ? "Solo Mode: three simulated participants (Marie, Lucas, Sophie) join automatically. No account, no invitations, no waiting."
            : "Multiplayer: you get a join code to share. Friends join with an alias from any device — no accounts."}
        </p>
      </section>
    </main>
  );
}
