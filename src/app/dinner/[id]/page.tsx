"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { createClient } from "@supabase/supabase-js";
import { loadParticipant, type StoredParticipant } from "@/lib/client/session";
import TechnicalProof from "./technical-proof";

type Participant = {
  id: string;
  display_name: string;
  participant_type: "real" | "virtual";
  role: string;
  presence_status: string;
  last_seen_at: string;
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
  nutrition?: { kcal: number; protein: number; carbs: number; fat: number };
  vegetarian: boolean;
  allergens: string[];
  missing: string[];
  reasons: string[];
  ingredients: ScaledIngredient[];
  steps: string[];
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
type Certificate = { certificateId: string; recipeName: string; checks: string[]; issuedAt: string; proposalId?: string };
type Tally = { approve: number; reject: number; abstain: number; outcome: string; closedBy: string; proposalId: string };
type YourPreferences = { diet: string | null; allergies: string[]; likes: string[]; dislikes: string[] };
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
  you: string;
  participants: Participant[];
  ingredients: IngredientRow[];
  proposals: ProposalRow[];
  votes: VoteRow[];
  certificate: Certificate | null;
  tally: Tally | null;
  incident: EventRow | null;
  lastInvalidation: EventRow | null;
  votingDeadline: string | null;
  yourFeedback: boolean | null;
  events: EventRow[];
  yourPreferences: YourPreferences;
};
type CatalogIngredient = { id: string; name: string; unit: string };

const ALLERGENS = ["gluten", "dairy", "egg", "fish", "shellfish", "nuts", "soy"];
const REALTIME_TABLES = ["participants", "ingredients", "recipe_proposals", "votes", "operation_events"];

const STATUS_TEXT: Record<string, string> = {
  setup: "Seeding the departments…",
  evaluating: "Recipe Selection Bureau is computing proposals…",
  proposals_ready: "Proposals ready. The Captain can open the voting.",
  voting: "Democratic Review Board in session. Cast your vote; the Captain closes.",
  voted: "Voting closed. Captain, approve the final recipe.",
  approved: "Dinner approved. Certificate issued.",
  cancelled: "Operation cancelled. All departments have been sent home.",
};

export default function DinnerTower() {
  const { id } = useParams<{ id: string }>();
  // undefined until the browser storage is read, so server and client render the same markup.
  const [stored, setStored] = useState<StoredParticipant | null | undefined>(undefined);
  useEffect(() => setStored(loadParticipant(id)), [id]);
  const [state, setState] = useState<DinnerState | null>(null);
  const [catalog, setCatalog] = useState<CatalogIngredient[]>([]);
  const [newIngredient, setNewIngredient] = useState("");
  const [newQuantity, setNewQuantity] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [diet, setDiet] = useState<"" | "vegetarian" | "vegan">("");
  const [allergies, setAllergies] = useState<string[]>([]);
  const [prefsDirty, setPrefsDirty] = useState(false);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const versionRef = useRef(1);

  const refresh = useCallback(async () => {
    if (!stored) return;
    const res = await fetch(`/api/dinner/${id}`, {
      cache: "no-store",
      headers: { authorization: `Bearer ${stored.realtimeToken}` },
    });
    if (res.ok) {
      const data: DinnerState = await res.json();
      versionRef.current = data.session.version;
      setState(data);
    }
  }, [id, stored]);

  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(refresh, 300);
  }, [refresh]);

  useEffect(() => {
    if (!stored) return;
    refresh();
    fetch("/api/ingredients").then((r) => r.json()).then(setCatalog);
    const poll = setInterval(refresh, 5000);
    const heartbeat = setInterval(() => {
      fetch(`/api/dinner/${id}/presence`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${stored.realtimeToken}` },
        body: JSON.stringify({ status: "online" }),
      });
    }, 15000);
    const goOffline = () => {
      fetch(`/api/dinner/${id}/presence`, {
        method: "POST",
        keepalive: true,
        headers: { "content-type": "application/json", authorization: `Bearer ${stored.realtimeToken}` },
        body: JSON.stringify({ status: "offline" }),
      });
    };
    window.addEventListener("beforeunload", goOffline);
    return () => {
      clearInterval(poll);
      clearInterval(heartbeat);
      window.removeEventListener("beforeunload", goOffline);
    };
  }, [id, stored, refresh]);

  // Realtime: session-scoped JWT claim keeps this subscriber inside its own operation.
  useEffect(() => {
    if (!stored) return;
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { accessToken: async () => stored.realtimeToken, auth: { persistSession: false } },
    );
    const channel = supabase.channel(`dinner:${id}`);
    for (const table of REALTIME_TABLES) {
      channel.on(
        "postgres_changes",
        { event: "*", schema: "public", table, filter: `session_id=eq.${id}` },
        scheduleRefresh,
      );
    }
    channel.on(
      "postgres_changes",
      { event: "*", schema: "public", table: "dinner_sessions", filter: `id=eq.${id}` },
      scheduleRefresh,
    );
    // Custom session JWT must be pushed to the Realtime socket explicitly.
    supabase.realtime.setAuth(stored.realtimeToken).then(() => {
      channel.subscribe((status) => setLive(status === "SUBSCRIBED"));
    });
    return () => {
      supabase.removeChannel(channel);
    };
  }, [id, stored, scheduleRefresh]);

  useEffect(() => {
    // Background refreshes must not discard choices the user has not saved yet.
    if (state?.yourPreferences && !prefsDirty) {
      setDiet((state.yourPreferences.diet as typeof diet) ?? "");
      setAllergies(state.yourPreferences.allergies);
    }
  }, [state?.yourPreferences, prefsDirty]);

  const telemetrySent = useRef<Record<string, boolean>>({});
  useEffect(() => {
    if (!stored || !state) return;
    const send = (kind: string) => {
      if (telemetrySent.current[kind]) return;
      telemetrySent.current[kind] = true;
      fetch(`/api/dinner/${id}/telemetry`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${stored.realtimeToken}` },
        body: JSON.stringify({ kind }),
      });
    };
    if (state.proposals.length > 0) send("proposal.viewed");
    if (state.certificate) send("certificate.viewed");
  }, [id, stored, state]);

  async function act(path: string, method: string, body?: Record<string, unknown>) {
    if (!stored) return false;
    setError(null);
    const res = await fetch(`/api/dinner/${id}${path}`, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${stored.realtimeToken}` },
      body: JSON.stringify({ ...body, expectedVersion: versionRef.current }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Action failed.");
    }
    await refresh();
    return res.ok;
  }

  if (stored === undefined) return <main className="tower">Loading operation…</main>;
  if (!stored) {
    return (
      <main className="tower">
        <p className="error">You are not a participant of this operation on this device.</p>
        <Link href="/join"><button className="primary">Join with a code</button></Link>
      </main>
    );
  }
  if (!state) return <main className="tower">Loading operation…</main>;

  const { session, participants, ingredients, proposals, votes, certificate, tally, events, incident, lastInvalidation } = state;
  const isCaptain = state.you === session.captain_participant_id;
  const captain = participants.find((p) => p.id === session.captain_participant_id);
  const topProposal = proposals[0];
  const approvedProposal = proposals.find((p) => p.id === certificate?.proposalId) ?? proposals[0];
  const invalidated = votes.filter((v) => v.invalidated_at);
  const myVote = votes.find((v) => v.participant_id === state.you && v.proposal_id === topProposal?.id && !v.invalidated_at);

  function voteCount(proposalId: string, vote: string) {
    return votes.filter((v) => v.proposal_id === proposalId && v.vote === vote && !v.invalidated_at).length;
  }
  function isOnline(p: Participant) {
    return p.participant_type === "virtual" || Date.now() - new Date(p.last_seen_at).getTime() < 45000;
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
          <span className="stamp">{session.mode}</span>
          <span className="stamp">v{session.version}</span>
          <span className={`stamp ${live ? "live" : ""}`}>{live ? "Live" : "Polling"}</span>
        </div>
      </header>
      <p className="status-line">{STATUS_TEXT[session.status] ?? session.status}</p>
      {isCaptain && !["approved", "cancelled"].includes(session.status) && (
        <p>
          <button
            className="link"
            onClick={() => {
              if (window.confirm("Cancel this dinner operation for everyone?")) act("/cancel", "POST");
            }}
          >
            Cancel operation
          </button>
        </p>
      )}
      {session.mode === "demo" && (
        <p className="fineprint">Demo scenario — simulated participants and prepared data; the workflows run for real.</p>
      )}
      {incident && (
        <p className="incident">
          ⚠ {String(incident.payload.department)} incident: {String(incident.payload.recipeName)} — {String(incident.payload.reason)}
        </p>
      )}
      {error && <p className="error">{error}</p>}

      <section className="participants">
        {participants.map((p) => (
          <span key={p.id} className={`participant ${p.participant_type} ${isOnline(p) ? "" : "offline"}`}>
            {p.display_name}{p.id === state.you ? " (you)" : ""}
            <em>
              {p.role === "captain" ? "Captain · " : ""}
              {p.participant_type === "virtual" ? "Virtual" : isOnline(p) ? "Online" : "Offline"}
            </em>
          </span>
        ))}
      </section>

      {session.mode === "multiplayer" && (
        <section className="card invite">
          <h2>Invite your friends</h2>
          <p className="mono">Join code: <strong>{session.join_code}</strong></p>
          <div className="actions">
            <button
              onClick={() => {
                navigator.clipboard.writeText(`${window.location.origin}/join?code=${session.join_code}`);
                setError(null);
              }}
            >
              Copy invite link
            </button>
          </div>
        </section>
      )}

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
                      <button className="link" onClick={() => act("/ingredients", "DELETE", { rowId: i.id })}>remove</button>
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
            {session.status === "voting" && (
              <p className="fineprint">Changing the fridge during voting invalidates all ballots.</p>
            )}
          </section>

          <section className="card">
            <h2>Your Preferences</h2>
            <label>
              Diet
              <select value={diet} onChange={(e) => {
                setDiet(e.target.value as typeof diet);
                setPrefsDirty(true);
              }}>
                <option value="">No restriction</option>
                <option value="vegetarian">Vegetarian</option>
                <option value="vegan">Vegan</option>
              </select>
            </label>
            <fieldset className="allergy-field">
              <legend>Allergies (critical)</legend>
              {ALLERGENS.map((a) => (
                <label key={a} className="check">
                  <input
                    type="checkbox"
                    checked={allergies.includes(a)}
                    onChange={(e) => {
                      setAllergies(e.target.checked ? [...allergies, a] : allergies.filter((x) => x !== a));
                      setPrefsDirty(true);
                    }}
                  />
                  {a}
                </label>
              ))}
            </fieldset>
            <div className="actions">
              <button
                className={prefsDirty ? "primary" : ""}
                onClick={async () => {
                  const { likes, dislikes } = state.yourPreferences;
                  if (await act("/preferences", "PATCH", { diet: diet === "" ? null : diet, allergies, likes, dislikes })) {
                    setPrefsDirty(false);
                  }
                }}
              >
                Save preferences
              </button>
            </div>
            {prefsDirty && <p className="fineprint">Unsaved changes: the departments do not know about them yet.</p>}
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
                  {approvedProposal.evaluation_details.nutrition && (
                    <p className="fineprint">
                      Per serving, estimated: {approvedProposal.evaluation_details.nutrition.kcal} kcal ·
                      {" "}{approvedProposal.evaluation_details.nutrition.protein} g protein ·
                      {" "}{approvedProposal.evaluation_details.nutrition.carbs} g carbs ·
                      {" "}{approvedProposal.evaluation_details.nutrition.fat} g fat
                    </p>
                  )}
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
                  <p>Would you cook this again?</p>
                  <div className="actions">
                    <button className={state.yourFeedback === true ? "primary" : ""} onClick={() => act("/feedback", "POST", { helpful: true })}>Yes</button>
                    <button className={state.yourFeedback === false ? "primary" : ""} onClick={() => act("/feedback", "POST", { helpful: false })}>No</button>
                  </div>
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
                    {d.nutrition ? ` · ~${d.nutrition.kcal} kcal/serving` : ""}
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
                      <button className={myVote?.vote === "approve" ? "primary" : ""} onClick={() => act("/vote", "POST", { proposalId: p.id, vote: "approve" })}>Vote approve</button>
                      <button className={myVote?.vote === "reject" ? "primary" : ""} onClick={() => act("/vote", "POST", { proposalId: p.id, vote: "reject" })}>Vote reject</button>
                      <button className={myVote?.vote === "abstain" ? "primary" : ""} onClick={() => act("/vote", "POST", { proposalId: p.id, vote: "abstain" })}>Abstain</button>
                    </div>
                  )}
                  {session.status === "voted" && isCaptain && p.id === tally?.proposalId && (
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
            {session.status === "proposals_ready" && tally?.outcome === "rejected" && (
              <p className="missing">The last recipe was rejected. The next vote is on the current top proposal.</p>
            )}
            {session.status === "proposals_ready" && isCaptain && proposals.length > 0 && (
              <div className="actions">
                <button className="primary" onClick={() => act("/voting", "POST", { action: "open" })}>Open voting</button>
              </div>
            )}
            {session.status === "proposals_ready" && !isCaptain && (
              <p className="fineprint">Waiting for the Captain to open the voting.</p>
            )}
            {session.status === "voting" && (
              <>
                <p className="fineprint">
                  Virtual participants vote by their profiles. The Captain closes the session;
                  the deadline closes it automatically
                  {state.votingDeadline ? ` at ${new Date(state.votingDeadline).toLocaleTimeString()}` : ""}.
                </p>
                {isCaptain && (
                  <div className="actions">
                    <button className="primary" onClick={() => act("/voting", "POST", { action: "close" })}>Close voting</button>
                  </div>
                )}
              </>
            )}
            {invalidated.length > 0 && (
              <p className="missing">
                {invalidated.length} ballot(s) invalidated{lastInvalidation ? `: ${String(lastInvalidation.payload.reason)}` : ""}.
              </p>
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
                      {who?.display_name ?? "unknown"} {who?.participant_type === "virtual" ? "(virtual)" : who?.role === "captain" ? "(captain)" : "(member)"}: <strong>{v.vote}</strong>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>

      <TechnicalProof id={id} token={stored.realtimeToken} />
    </main>
  );
}
