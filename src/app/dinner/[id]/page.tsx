"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";

type Participant = {
  id: string;
  display_name: string;
  participant_type: "real" | "virtual";
  role: string;
};
type IngredientRow = { id: string; name: string; quantity: number; unit: string };
type ScaledIngredient = {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  optional: boolean;
  available: boolean;
  substitutedBy?: string;
};
type ProposalDetails = {
  recipeName: string;
  description: string;
  category: string;
  difficulty: string;
  totalMinutes: number;
  estimatedCost: number;
  vegetarian: boolean;
  allergens: string[];
  missing: string[];
  reasons: string[];
  ingredients: ScaledIngredient[];
  steps: string[];
  scoreBreakdown: { ingredientMatch: number; time: number; preference: number; budget: number };
};
type ProposalRow = {
  id: string;
  recipe_id: string;
  score: number;
  evaluation_details: ProposalDetails;
  substitutions: { from: string; to: string }[];
};
type VoteRow = { proposal_id: string; participant_id: string; vote: string; invalidated_at: string | null };
type EventRow = { event_type: string; payload: Record<string, unknown>; created_at: string };
type Certificate = { certificateId: string; recipeName: string; checks: string[]; issuedAt: string };
type Tally = { approve: number; reject: number; abstain: number; outcome: string; closedBy: string };
type Session = {
  id: string;
  join_code: string;
  status: string;
  mode: string;
  servings: number;
  time_limit_minutes: number;
  budget_limit: number;
  version: number;
  captain_participant_id: string;
};
type DinnerState = {
  session: Session;
  participants: Participant[];
  ingredients: IngredientRow[];
  proposals: ProposalRow[];
  votes: VoteRow[];
  certificate: Certificate | null;
  tally: Tally | null;
  events: EventRow[];
};
type CatalogIngredient = { id: string; name: string; unit: string };

const STATUS_TEXT: Record<string, string> = {
  setup: "Seeding the departments…",
  evaluating: "Recipe Selection Bureau is computing proposals…",
  proposals_ready: "Proposals ready. Open the voting when you are.",
  voting: "Democratic Review Board in session. Cast your vote, then close the voting.",
  voted: "Voting closed. Captain, approve the final recipe.",
  approved: "Dinner approved. Certificate issued.",
};

export default function DinnerTower() {
  const { id } = useParams<{ id: string }>();
  const [state, setState] = useState<DinnerState | null>(null);
  const [catalog, setCatalog] = useState<CatalogIngredient[]>([]);
  const [newIngredient, setNewIngredient] = useState("");
  const [newQuantity, setNewQuantity] = useState(1);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/dinner/${id}`, { cache: "no-store" });
    if (res.ok) setState(await res.json());
  }, [id]);

  useEffect(() => {
    refresh();
    fetch("/api/ingredients").then((r) => r.json()).then(setCatalog);
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [refresh]);

  async function act(path: string, method: string, body?: unknown) {
    setError(null);
    const res = await fetch(`/api/dinner/${id}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Action failed.");
    }
    await refresh();
  }

  if (!state) return <main className="tower">Loading operation…</main>;
  const { session, participants, ingredients, proposals, votes, certificate, tally, events } = state;
  const captain = participants.find((p) => p.id === session.captain_participant_id);
  const topProposal = proposals[0];
  const approvedProposal = proposals.find((p) => p.id === (certificate as (Certificate & { proposalId?: string }) | null)?.proposalId) ?? proposals[0];

  function voteCount(proposalId: string, vote: string) {
    return votes.filter((v) => v.proposal_id === proposalId && v.vote === vote && !v.invalidated_at).length;
  }

  return (
    <main className="tower">
      <header className="tower-header">
        <div>
          <p className="kicker">Dinner Control Tower</p>
          <h1>Operation {session.id.slice(0, 8).toUpperCase()}</h1>
        </div>
        <div className="stamps">
          <span className={`stamp status-${session.status}`}>{session.status.replace("_", " ")}</span>
          <span className="stamp">join {session.join_code}</span>
          <span className="stamp">v{session.version}</span>
        </div>
      </header>
      <p className="status-line">{STATUS_TEXT[session.status] ?? session.status}</p>
      {error && <p className="error">{error}</p>}

      <section className="participants">
        {participants.map((p) => (
          <span key={p.id} className={`participant ${p.participant_type}`}>
            {p.display_name}
            <em>{p.role === "captain" ? "Captain · Real" : p.participant_type === "virtual" ? "Virtual" : "Real"}</em>
          </span>
        ))}
      </section>

      <div className="tower-grid">
        <div className="column">
          <section className="card">
            <h2>Fridge / Shared Ingredients</h2>
            <table className="data">
              <tbody>
                {ingredients.map((i) => (
                  <tr key={i.id}>
                    <td>{i.name}</td>
                    <td className="mono">{i.quantity} {i.unit}</td>
                    <td>
                      <button className="link" onClick={() => act(`/ingredients?rowId=${i.id}`, "DELETE")}>remove</button>
                    </td>
                  </tr>
                ))}
                {ingredients.length === 0 && (
                  <tr><td colSpan={3} className="fineprint">The fridge is empty. Add ingredients to feed the Bureau.</td></tr>
                )}
              </tbody>
            </table>
            <div className="add-row">
              <select value={newIngredient} onChange={(e) => setNewIngredient(e.target.value)}>
                <option value="">Add ingredient…</option>
                {catalog.map((c) => (
                  <option key={c.id} value={c.id}>{c.name} ({c.unit})</option>
                ))}
              </select>
              <input type="number" min={0.1} step={0.5} value={newQuantity} onChange={(e) => setNewQuantity(Number(e.target.value))} />
              <button
                className="primary"
                disabled={!newIngredient || newQuantity <= 0}
                onClick={() => act("/ingredients", "POST", { ingredientId: newIngredient, quantity: newQuantity })}
              >
                Add
              </button>
            </div>
          </section>

          <section className="card">
            <h2>Dinner Setup</h2>
            <ul className="data-list mono">
              <li>Servings: {session.servings}</li>
              <li>Time limit: {session.time_limit_minutes} min</li>
              <li>Budget: {session.budget_limit} EUR</li>
              <li>Captain: {captain?.display_name ?? "—"}</li>
            </ul>
          </section>

          <section className="card">
            <h2>Operation Timeline</h2>
            <ul className="timeline">
              {events.map((e, i) => (
                <li key={i}>
                  <span className="mono">{new Date(e.created_at).toLocaleTimeString()}</span> {e.event_type}
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="column">
          {session.status === "approved" && certificate && (
            <section className="card certificate">
              <h2>Certificate of Approved Dinner</h2>
              <p className="cert-id mono">No. {certificate.certificateId}</p>
              <p><strong>{certificate.recipeName}</strong> is hereby approved for consumption.</p>
              <ul className="data-list">
                {certificate.checks.map((c) => <li key={c}>✓ {c}</li>)}
              </ul>
              <p className="fineprint">Issued {new Date(certificate.issuedAt).toLocaleString()} · Certificate Office</p>
              {approvedProposal && (
                <div className="final-recipe">
                  <h3>Final recipe — {approvedProposal.evaluation_details.recipeName}</h3>
                  <p className="fineprint">
                    {session.servings} servings · {approvedProposal.evaluation_details.totalMinutes} min ·
                    estimated {approvedProposal.evaluation_details.estimatedCost} EUR
                  </p>
                  <ul className="data-list mono">
                    {approvedProposal.evaluation_details.ingredients
                      .filter((i) => i.available || !i.optional)
                      .map((i) => (
                        <li key={i.id}>
                          {i.quantity} {i.unit} {i.name}
                          {i.substitutedBy ? ` (substituted with ${i.substitutedBy})` : ""}
                          {i.optional ? " · optional" : ""}
                        </li>
                      ))}
                  </ul>
                  <ol className="steps">
                    {approvedProposal.evaluation_details.steps.map((s, i) => <li key={i}>{s}</li>)}
                  </ol>
                </div>
              )}
            </section>
          )}

          <section className="card">
            <h2>Recipe Proposals</h2>
            {proposals.length === 0 && <p className="fineprint">No proposals yet. Add ingredients and the Bureau will compute.</p>}
            {proposals.map((p) => {
              const d = p.evaluation_details;
              return (
                <article key={p.id} className="proposal">
                  <div className="proposal-head">
                    <h3>{d.recipeName}</h3>
                    <span className="stamp score">{p.score.toFixed(4)}</span>
                  </div>
                  <p className="fineprint">{d.description}</p>
                  <p className="mono meta">
                    {d.totalMinutes} min · {d.estimatedCost} EUR · {d.difficulty}
                    {d.vegetarian ? " · vegetarian" : ""} · {d.category}
                  </p>
                  {d.missing.length > 0 && <p className="missing">Missing: {d.missing.join(", ")}</p>}
                  {p.substitutions.length > 0 && (
                    <p className="subs">Substitutions: {p.substitutions.map((s) => `${s.from} → ${s.to}`).join(", ")}</p>
                  )}
                  {d.allergens.length > 0 && <p className="allergens">Allergens: {d.allergens.join(", ")}</p>}
                  <details>
                    <summary>Why this score</summary>
                    <ul className="reasons">
                      {d.reasons.map((r, i) => <li key={i}>{r}</li>)}
                    </ul>
                  </details>
                  {(session.status === "voting" || session.status === "voted") && (
                    <p className="mono vote-counts">
                      approve {voteCount(p.id, "approve")} · reject {voteCount(p.id, "reject")} · abstain {voteCount(p.id, "abstain")}
                    </p>
                  )}
                  {session.status === "voting" && p.id === topProposal?.id && (
                    <div className="actions">
                      <button onClick={() => act("/vote", "POST", { proposalId: p.id, vote: "approve" })}>Vote approve</button>
                      <button onClick={() => act("/vote", "POST", { proposalId: p.id, vote: "reject" })}>Vote reject</button>
                      <button onClick={() => act("/vote", "POST", { proposalId: p.id, vote: "abstain" })}>Abstain</button>
                    </div>
                  )}
                  {session.status === "voted" && (
                    <div className="actions">
                      <button className="primary" onClick={() => act("/approve", "POST", { proposalId: p.id })}>
                        Approve this recipe
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </section>

          <section className="card">
            <h2>Democratic Review Board</h2>
            {session.status === "proposals_ready" && (
              <div className="actions">
                <button className="primary" onClick={() => act("/voting", "POST", { action: "open" })}>Open voting</button>
              </div>
            )}
            {session.status === "voting" && (
              <>
                <p className="fineprint">Virtual participants vote by their profiles. Captain closes the session.</p>
                <div className="actions">
                  <button className="primary" onClick={() => act("/voting", "POST", { action: "close" })}>Close voting</button>
                </div>
              </>
            )}
            {tally && (
              <p className="mono">
                Result: {tally.approve} approve / {tally.reject} reject / {tally.abstain} abstain → {tally.outcome}
                (closed by {tally.closedBy})
              </p>
            )}
            {votes.length > 0 && (
              <ul className="data-list">
                {votes.filter((v) => !v.invalidated_at).map((v, i) => {
                  const who = participants.find((p) => p.id === v.participant_id);
                  return (
                    <li key={i}>
                      {who?.display_name ?? "unknown"} {who?.participant_type === "virtual" ? "(virtual)" : "(captain)"}: <strong>{v.vote}</strong>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
