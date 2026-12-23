"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { PenLine, Refrigerator, Search, Utensils, Vote } from "lucide-react";
import { storeParticipant } from "@/lib/client/session";

const DEMOS = [
  { id: "normal-dinner", title: "Normal Dinner", text: "Nothing goes wrong. All 12 departments still get involved." },
  { id: "allergy-detected", title: "Allergy Detected", text: "Sophie declares a nut allergy after pesto makes the shortlist." },
  { id: "last-minute-changes", title: "Last-minute Changes", text: "Ingredients keep arriving. The burst becomes one recalculation." },
];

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
      <header className="hero">
        <p className="kicker">Department of Domestic Operations</p>
        <h1>EatOps</h1>
        <p className="tagline">You just want dinner. Unfortunately, 12 departments have to approve it.</p>
        <ol className="hero-steps">
          <li><Refrigerator aria-hidden /><strong>Stock</strong> Say what is in the fridge.</li>
          <li><Search aria-hidden /><strong>Inspect</strong> The departments shortlist real recipes.</li>
          <li><Vote aria-hidden /><strong>Vote</strong> Everyone gets a ballot.</li>
          <li><PenLine aria-hidden /><strong>Approve</strong> The Captain signs.</li>
          <li><Utensils aria-hidden /><strong>Eat</strong> You get a certificate, and a recipe.</li>
        </ol>
      </header>

      {error && <p className="error" role="alert">{error}</p>}

      <section className="card setup">
        <h2 className="section-title">File a dinner</h2>
        <div className="mode-toggle" role="group" aria-label="Who is eating">
          <button aria-pressed={mode === "solo"} className={mode === "solo" ? "primary" : ""} onClick={() => setMode("solo")}>Just me</button>
          <button aria-pressed={mode === "multiplayer"} className={mode === "multiplayer" ? "primary" : ""} onClick={() => setMode("multiplayer")}>With friends</button>
        </div>
        <p className="fineprint">
          {mode === "solo"
            ? "Three simulated colleagues, Marie, Lucas and Sophie, join and vote. No account needed."
            : "You get a code to share. Friends join with an alias from any device, no accounts."}
        </p>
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
            Minutes available
            <input type="number" min={10} max={240} step={5} value={timeLimitMinutes} onChange={(e) => setTimeLimitMinutes(Number(e.target.value))} />
          </label>
          <label>
            Budget (EUR)
            <input type="number" min={1} max={500} value={budgetLimit} onChange={(e) => setBudgetLimit(Number(e.target.value))} />
          </label>
        </div>
        <div className="actions">
          <button className="primary big" onClick={start} disabled={busy || !captainName.trim()}>
            {busy ? "Filing…" : mode === "solo" ? "Try it yourself" : "Create and invite friends"}
          </button>
          <Link href="/join" className="button">Join with a code</Link>
        </div>
      </section>

      <section>
        <h2 className="section-title">Or watch one play out</h2>
        <p className="section-lead">About a minute each. The people are simulated; the workflows are real.</p>
        <div className="demo-grid">
          {DEMOS.map((d) => (
            <button key={d.id} className="demo" disabled={busy} onClick={() => startDemo(d.id)}>
              <strong>{d.title}</strong>
              <span>{d.text}</span>
            </button>
          ))}
        </div>
      </section>
    </main>
  );
}
