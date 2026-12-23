"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { createClient } from "@supabase/supabase-js";
import { Minus, Plus, ThumbsDown, ThumbsUp } from "lucide-react";
import { loadParticipant, type StoredParticipant } from "@/lib/client/session";
import { DepartmentFiles, DepartmentStrip } from "./departments";
import LiveStatus, { evaluationActivity, list, Notices, TabTitle, type Activity, type NoticeInput } from "./live-status";
import StateBadge from "./state-badge";
import StagePanel, { stageOf } from "./stage-panel";
import TechnicalProof, { useProof } from "./technical-proof";
import { ActionBar, ConfirmDialog, TURN_ACTIONS } from "./your-turn";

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

// A fridge that makes several recipes possible, for people who just want to try it.
const SAMPLE_FRIDGE: [string, number][] = [
  ["spaghetti", 400], ["canned-tomato", 600], ["onion", 1], ["garlic", 4], ["olive-oil", 40], ["parmesan", 40],
];

const EVENT_TEXT: Record<string, string> = {
  "dinner.session.created": "Operation opened",
  "dinner.session.cancelled": "Operation cancelled",
  "dinner.participants.seeded": "Marie, Lucas and Sophie (simulated) joined",
  "dinner.participant.joined": "A new participant joined",
  "dinner.preferences.updated": "Preferences changed",
  "dinner.recipe.proposed": "New recipes on the table",
  "dinner.notification.delivered": "Participant notified",
  "dinner.incident.raised": "Food Safety raised an incident",
  "dinner.voting.opened": "Vote opened",
  "dinner.vote.submitted": "Simulated participant voted",
  "dinner.votes.invalidated": "Ballots voided by a change",
  "dinner.voting.superseded": "Vote dropped: the operation had changed",
  "dinner.voting.tallied": "Votes counted",
  "dinner.approval.failed": "Approval refused",
  "dinner.certificate.issued": "Certificate issued",
  "dinner.telemetry.batch": "Usage events saved in one batch",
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
  const [stocking, setStocking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [signedAt, setSignedAt] = useState(0);
  const [confirming, setConfirming] = useState<"sign" | "cancel" | null>(null);
  // Follow the departments closely while they work, and relax when it is a person's turn.
  const working = !state || ["setup", "evaluating", "voted"].includes(state.session.status);
  const proof = useProof(id, stored?.realtimeToken, working ? 1500 : 4000);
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

  // Each action needs the version left by the previous one, so quick clicks wait in line
  // instead of conflicting with each other.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  function act(path: string, method: string, body?: Record<string, unknown>): Promise<boolean> {
    const next = queue.current.then(() => send(path, method, body));
    queue.current = next.catch(() => {});
    return next;
  }

  async function send(path: string, method: string, body?: Record<string, unknown>) {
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

  async function stockSample() {
    setStocking(true);
    for (const [ingredientId, quantity] of SAMPLE_FRIDGE) {
      if (!(await act("/ingredients", "POST", { ingredientId, quantity }))) break;
    }
    setStocking(false);
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/join?code=${state?.session.join_code}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy the link. Share the join code instead.");
    }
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

  function isOnline(p: Participant) {
    return p.participant_type === "virtual" || Date.now() - new Date(p.last_seen_at).getTime() < 45000;
  }

  const stage = stageOf(session.status, ingredients.length > 0);
  const cancelled = session.status === "cancelled";
  const closed = cancelled || session.status === "approved";
  const captainName = captain?.display_name ?? "the Captain";
  const ballots = topProposal ? votes.filter((v) => v.proposal_id === topProposal.id && !v.invalidated_at) : [];
  const votedProposal = proposals.find((p) => p.id === tally?.proposalId);
  const nextAfterRejection = session.status === "proposals_ready" && tally?.outcome === "rejected";

  const panelTitle = cancelled
    ? "Operation cancelled"
    : session.status === "setup"
      ? "Opening the file…"
      : session.status === "approved"
        ? `Dinner is approved: ${certificate?.recipeName ?? "see the certificate"}`
        : session.status === "voted"
          ? isCaptain ? "Sign off the winning recipe" : `Waiting for ${captainName} to sign`
          : session.status === "voting"
            ? `Vote on ${topProposal?.evaluation_details.recipeName ?? "the top recipe"}`
            : ingredients.length === 0
              ? "What is in the fridge?"
              : session.status === "evaluating"
                ? "The departments are inspecting your fridge"
                : topProposal
                  ? `Top recipe: ${topProposal.evaluation_details.recipeName}`
                  : "No recipe survived the inspection";

  // Whose move is it? Demos play by themselves, so it is never the visitor's turn there.
  const demo = session.mode === "demo";
  const stocked = ingredients.length > 0;
  const approvalRun = proof?.runs.find((r) => r.workflow_name === "final-approval");
  const issuing =
    session.status === "voted" &&
    (approvalRun?.status === "running" || (approvalRun?.status !== "failed" && Date.now() - signedAt < 10000));
  const busy = session.status === "setup" || (session.status === "evaluating" && stocked) || issuing;
  const myTurn = !demo && (session.status === "voting" ? !myVote || isCaptain : isCaptain || !stocked);

  const missingVoters = participants
    .filter((p) => !ballots.some((b) => b.participant_id === p.id) && !(demo && p.id === captain?.id))
    .map((p) => (p.id === state.you ? "you" : p.display_name));
  const opensVote = demo ? "The vote opens by itself" : isCaptain ? "You open the vote" : `${captainName} opens the vote`;

  function currentActivity(): Activity | null {
    if (closed) return null;
    if (session.status === "setup") {
      return { badge: "Setting up", now: "Seating Marie, Lucas and Sophie, the simulated guests", next: demo ? "The demo stocks the fridge" : "You stock the fridge", working: true };
    }
    if (!stocked) {
      return demo
        ? { badge: "Demo playing", now: "The demo is stocking the fridge", next: "The departments inspect it", working: true }
        : { badge: "Your turn", now: stocking ? "Stocking the sample fridge" : "Waiting for your first ingredient", next: "The departments score 30 recipes with what you have", working: false };
    }
    if (session.status === "evaluating") return evaluationActivity(proof, opensVote);
    if (session.status === "proposals_ready") {
      return {
        badge: demo ? "Demo playing" : isCaptain ? "Your turn" : `Waiting for ${captainName}`,
        now: demo
          ? "The recipes are ready and the demo is choosing its next move"
          : !topProposal
            ? "Waiting for a change in the fridge or the restrictions"
            : isCaptain ? "Waiting for you to open the vote" : `Waiting for ${captainName} to open the vote`,
        next: topProposal ? "Everyone votes on the top recipe" : "The departments try again",
        working: false,
      };
    }
    if (session.status === "voting") {
      const allIn = missingVoters.length === 0;
      return {
        badge: demo ? "Voting" : !myVote ? "Your turn" : !allIn ? "Waiting for votes" : isCaptain ? "Your turn" : `Waiting for ${captainName}`,
        now: !allIn
          ? `Waiting for ${list(missingVoters)} to vote`
          : demo ? "The guests have voted" : `Every vote is in. Waiting for ${isCaptain ? "you" : captainName} to close the vote`,
        next: "The votes are counted",
        working: false,
      };
    }
    if (issuing) {
      return { badge: "Issuing certificate", now: "Quality Assurance is checking the recipe one last time", next: "You get the certificate and the full recipe", working: true };
    }
    return {
      badge: demo ? "Demo playing" : isCaptain ? "Your turn" : `Waiting for ${captainName}`,
      now: demo ? "The demo Captain is signing" : `Waiting for ${isCaptain ? "your" : `${captainName}'s`} signature`,
      next: "A last safety check, then the certificate",
      working: false,
    };
  }
  const activity = currentActivity();

  const badge = cancelled
    ? { state: "cancelled", label: "Cancelled" }
    : session.status === "approved"
      ? { state: "completed", label: "Approved" }
      : {
          state: activity!.badge === "Your turn" ? "turn" : busy || demo ? "running" : "waiting",
          label: activity!.badge,
        };

  const lastAllergy = events.findLast((e) => e.event_type === "dinner.preferences.updated" && Array.isArray(e.payload.allergies) && e.payload.allergies.length > 0 && e.payload.participant);
  const notices: NoticeInput[] = [];
  if (session.status === "proposals_ready" && stocked && topProposal) {
    notices.push({ key: `ready-${topProposal.id}`, text: `Recipes are ready. On top: ${topProposal.evaluation_details.recipeName}.`, tone: "good" });
  }
  if (lastAllergy) {
    notices.push({ key: `allergy-${lastAllergy.created_at}`, text: `${lastAllergy.payload.participant} just declared an allergy: ${list(lastAllergy.payload.allergies as string[])}.`, tone: "bad" });
  }
  if (incident) {
    notices.push({ key: `incident-${incident.created_at}`, text: `Food Safety blocked ${incident.payload.recipeName}.`, tone: "bad" });
  }
  if (lastInvalidation) {
    notices.push({ key: `void-${lastInvalidation.created_at}`, text: `The vote was voided: ${lastInvalidation.payload.reason}.`, tone: "bad" });
  }
  if (session.status === "voting" && (demo || !isCaptain)) {
    notices.push({ key: `voting-${state.votingDeadline}`, text: "The vote is open.", tone: "turn" });
  }
  if (certificate) notices.push({ key: `cert-${certificate.certificateId}`, text: "Certificate issued. You may cook.", tone: "good" });

  // The one decision this person has to make now, drawn in the panel and in the bottom bar.
  const canSign = session.status === "voted" && isCaptain && !demo && !issuing && Boolean(votedProposal);
  const openVoteButton = <button className="primary" onClick={() => act("/voting", "POST", { action: "open" })}>Open the vote</button>;
  const closeVoteButton = <button onClick={() => act("/voting", "POST", { action: "close" })}>Close the vote now</button>;
  const signButton = <button className="primary" onClick={() => setConfirming("sign")}>Approve this dinner</button>;
  const ballotButtons = topProposal && (["approve", "reject", "abstain"] as const).map((v) => (
    <button
      key={v}
      aria-pressed={myVote?.vote === v}
      className={myVote?.vote === v ? "primary" : ""}
      onClick={() => act("/vote", "POST", { proposalId: topProposal.id, vote: v })}
    >
      {v === "approve" ? <ThumbsUp aria-hidden /> : v === "reject" ? <ThumbsDown aria-hidden /> : <Minus aria-hidden />}
      {v === "approve" ? "Approve" : v === "reject" ? "Reject" : "Abstain"}
    </button>
  ));
  const topName = topProposal?.evaluation_details.recipeName;
  const turn =
    demo || !activity || activity.badge !== "Your turn"
      ? null
      : session.status === "proposals_ready" && topProposal
        ? { step: "open", title: `Top recipe: ${topName}`, buttons: openVoteButton }
        : session.status === "voting" && topProposal
          ? myVote
            ? { step: "close", title: "Every vote is in", buttons: closeVoteButton }
            : { step: "vote", title: `Vote on ${topName}`, buttons: ballotButtons }
          : canSign
            ? { step: "sign", title: `Sign off ${votedProposal!.evaluation_details.recipeName}`, buttons: signButton }
            : null;
  const turnActions = (step: string) => (turn?.step === step ? { [TURN_ACTIONS]: step } : {});

  return (
    <main className="tower">
      <TabTitle label={badge.label} />
      <div className="dock">
        <Notices current={notices} />
        {turn && <ActionBar key={turn.step} step={turn.step} title={turn.title}>{turn.buttons}</ActionBar>}
      </div>
      {confirming === "sign" && canSign && votedProposal && tally && (
        <ConfirmDialog
          title="Sign the certificate?"
          confirm="Sign it"
          dismiss="Not yet"
          onClose={() => setConfirming(null)}
          onConfirm={async () => { if (await act("/approve", "POST", { proposalId: votedProposal.id })) setSignedAt(Date.now()); }}
        >
          <p className="confirm-recipe">{votedProposal.evaluation_details.recipeName}</p>
          <p>{tally.approve} approve, {tally.reject} reject, {tally.abstain} abstain.</p>
          <p className="allergens">
            {votedProposal.evaluation_details.allergens.length > 0
              ? `Contains: ${votedProposal.evaluation_details.allergens.join(", ")}.`
              : "No listed allergens."}
          </p>
          <p>Once signed, the fridge, the votes and the recipe are final.</p>
        </ConfirmDialog>
      )}
      {confirming === "cancel" && !closed && (
        <ConfirmDialog
          title="Cancel this dinner?"
          confirm="Cancel for everyone"
          dismiss="Keep the dinner"
          danger
          onClose={() => setConfirming(null)}
          onConfirm={() => act("/cancel", "POST")}
        >
          <p>Every department stops working and all participants lose this operation. This cannot be undone.</p>
        </ConfirmDialog>
      )}
      <header className="tower-header">
        <div>
          <Link href="/" className="wordmark">EatOps</Link>
          <p className="mono op-id">Operation {session.id.slice(0, 8).toUpperCase()}</p>
        </div>
        <section className="participants" aria-label="Participants">
          {participants.map((p) => (
            <span key={p.id} className={`participant ${p.participant_type} ${isOnline(p) ? "" : "offline"}`}>
              {p.display_name}{p.id === state.you && p.display_name !== "You" ? " (you)" : ""}
              <em>
                {p.role === "captain" ? "Captain · " : ""}
                {p.participant_type === "virtual" ? "Simulated" : isOnline(p) ? "Online" : "Offline"}
              </em>
            </span>
          ))}
        </section>
        <Link href="/" className="button new-dinner"><Plus aria-hidden /> New dinner</Link>
      </header>

      <StagePanel
        stage={stage}
        cancelled={cancelled}
        title={panelTitle}
        badge={badge}
        yourTurn={badge.state === "turn"}
        footer={proof && <DepartmentStrip proof={proof} />}
      >
        {activity && <LiveStatus activity={activity} />}
        {cancelled && (
          <>
            <p>All departments have been sent home.</p>
            <Link href="/" className="button start-over"><Plus aria-hidden /> Start a new dinner</Link>
          </>
        )}

        {!closed && session.status !== "voting" && session.status !== "voted" && ingredients.length === 0 && (
          <>
            <p>Add what you have below, or start from a stocked fridge. Recipes are recalculated after every change.</p>
            {session.mode !== "demo" && (
              <div className="actions">
                <button className="primary" disabled={stocking} onClick={stockSample}>
                  {stocking ? "Stocking…" : "Use a sample fridge"}
                </button>
              </div>
            )}
          </>
        )}

        {session.status === "proposals_ready" && ingredients.length > 0 && (
          <>
            {nextAfterRejection && <p className="missing">The last recipe was rejected, so the next one is up.</p>}
            <p>
              {topProposal
                ? isCaptain
                  ? "Put it to the vote, or keep changing the fridge and preferences."
                  : `${captainName} opens the vote. You can still change the fridge and your preferences.`
                : "Add more ingredients, or relax a restriction."}
            </p>
            {isCaptain && topProposal && (
              <div className="actions" {...turnActions("open")}>{openVoteButton}</div>
            )}
          </>
        )}

        {session.status === "voting" && topProposal && (
          <>
            <div className="actions ballot" role="group" aria-label="Your vote" {...turnActions("vote")}>{ballotButtons}</div>
            <Ballots ballots={ballots} participants={participants} />
            <p className="fineprint">
              {state.votingDeadline ? `The vote closes by itself at ${new Date(state.votingDeadline).toLocaleTimeString()}. ` : ""}
              Changing the fridge now voids every ballot.
            </p>
            {isCaptain && (
              <div className="actions" {...turnActions("close")}>{closeVoteButton}</div>
            )}
          </>
        )}

        {session.status === "voted" && tally && (
          <>
            <p>
              <strong>{votedProposal?.evaluation_details.recipeName}</strong>: {tally.approve} approve, {tally.reject} reject,{" "}
              {tally.abstain} abstain.{tally.outcome === "tie" ? " It is a tie, so the Captain decides." : ""}
            </p>
            {canSign && <div className="actions" {...turnActions("sign")}>{signButton}</div>}
          </>
        )}

        {session.status === "approved" && (
          <>
            <p>All that is left is to cook it. The full recipe is on the certificate.</p>
            <Link href="/" className="button start-over"><Plus aria-hidden /> Start a new dinner</Link>
          </>
        )}

        {session.mode === "demo" && !closed && (
          <p className="fineprint">Demo: simulated people and prepared data, real workflows. It plays by itself, so just watch.</p>
        )}
        {invalidated.length > 0 && !closed && lastInvalidation && (
          <p className="missing">{invalidated.length} earlier ballot(s) voided: {String(lastInvalidation.payload.reason)}.</p>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </StagePanel>

      {incident && (
        <p className="incident">
          <strong>Food Safety blocked {String(incident.payload.recipeName)}.</strong> {String(incident.payload.reason)}
        </p>
      )}

      {session.status === "approved" && certificate && (
        <section className="certificate">
          <p className="cert-kicker">Certificate of Approved Dinner</p>
          <h2>{certificate.recipeName}</h2>
          <p className="cert-id mono">No. {certificate.certificateId}</p>
          <ul className="cert-checks">
            {certificate.checks.map((c) => <li key={c}>✓ {c.replaceAll("-", " ")}</li>)}
          </ul>
          {approvedProposal && (
            <div className="final-recipe">
              <p className="mono">
                {session.servings} servings · {approvedProposal.evaluation_details.totalMinutes} min · about{" "}
                {approvedProposal.evaluation_details.estimatedCost} EUR
              </p>
              <div className="recipe-columns">
                <div>
                  <h3>Ingredients</h3>
                  <ul className="data-list">
                    {approvedProposal.evaluation_details.ingredients
                      .filter((i) => i.available || !i.optional)
                      .map((i) => (
                        <li key={i.id}>
                          <span className="mono">{i.quantity} {i.unit === "unit" ? "×" : i.unit}</span> {i.name}
                          {i.substitutedBy ? " (substitute)" : ""}
                          {!i.available ? " (to buy)" : ""}
                        </li>
                      ))}
                  </ul>
                </div>
                <div>
                  <h3>Method</h3>
                  <ol className="steps">
                    {approvedProposal.evaluation_details.steps.map((s, i) => <li key={i}>{s}</li>)}
                  </ol>
                </div>
              </div>
              {approvedProposal.evaluation_details.allergens.length > 0 && (
                <p className="allergens">Contains: {approvedProposal.evaluation_details.allergens.join(", ")}. Check labels for traces.</p>
              )}
              {approvedProposal.evaluation_details.nutrition && (
                <p className="fineprint">
                  Per serving, estimated: {approvedProposal.evaluation_details.nutrition.kcal} kcal ·{" "}
                  {approvedProposal.evaluation_details.nutrition.protein} g protein ·{" "}
                  {approvedProposal.evaluation_details.nutrition.carbs} g carbs ·{" "}
                  {approvedProposal.evaluation_details.nutrition.fat} g fat
                </p>
              )}
              <div className="feedback">
                <span>Would you cook this again?</span>
                <button aria-pressed={state.yourFeedback === true} className={state.yourFeedback === true ? "primary" : ""} onClick={() => act("/feedback", "POST", { helpful: true })}>Yes</button>
                <button aria-pressed={state.yourFeedback === false} className={state.yourFeedback === false ? "primary" : ""} onClick={() => act("/feedback", "POST", { helpful: false })}>No</button>
              </div>
            </div>
          )}
        </section>
      )}

      {session.mode === "multiplayer" && !closed && (
        <section className="card invite">
          <h2>Invite your friends</h2>
          <p>Join code <strong className="mono join-code">{session.join_code}</strong></p>
          <button onClick={copyInvite}>{copied ? "Link copied" : "Copy invite link"}</button>
        </section>
      )}

      {!closed && (
        <div className="tower-grid">
          <div className="column">
            <section className="card">
              <h2>Shared fridge</h2>
              <table className="data">
                <tbody>
                  {ingredients.map((i) => (
                    <tr key={i.id}>
                      <td>{i.name}</td>
                      <td className="mono">{i.quantity} {i.unit === "unit" ? "×" : i.unit}</td>
                      <td>
                        <button className="link" aria-label={`Remove ${i.name}`} onClick={() => act("/ingredients", "DELETE", { rowId: i.id })}>Remove</button>
                      </td>
                    </tr>
                  ))}
                  {ingredients.length === 0 && (
                    <tr><td colSpan={3} className="fineprint">Empty. The Bureau can only suggest what you could buy.</td></tr>
                  )}
                </tbody>
              </table>
              <div className="add-row">
                <select aria-label="Ingredient" value={newIngredient} onChange={(e) => setNewIngredient(e.target.value)}>
                  <option value="">Add ingredient…</option>
                  {catalog.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} ({c.unit === "unit" ? "pieces" : c.unit})</option>
                  ))}
                </select>
                <input aria-label="Quantity" type="number" min={0.1} step={0.5} value={newQuantity} onChange={(e) => setNewQuantity(Number(e.target.value))} />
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
              <h2>Your preferences</h2>
              <label>
                Diet
                <select
                  value={diet}
                  onChange={(e) => {
                    setDiet(e.target.value as typeof diet);
                    setPrefsDirty(true);
                  }}
                >
                  <option value="">No restriction</option>
                  <option value="vegetarian">Vegetarian</option>
                  <option value="vegan">Vegan</option>
                </select>
              </label>
              <fieldset className="allergy-field">
                <legend>Allergies (never put to a vote)</legend>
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
              {prefsDirty && <p className="missing">Unsaved changes: the departments do not know about them yet.</p>}
            </section>
          </div>

          <section className="column proposals">
            <h2 className="section-title">Recipes on the table</h2>
            <p className="section-lead">
              For {session.servings}, in {session.time_limit_minutes} minutes, under {session.budget_limit} EUR.
            </p>
            {proposals.length === 0 && <p className="fineprint">Nothing yet. The Bureau is working on it.</p>}
            {proposals.map((p, i) => {
              const d = p.evaluation_details;
              const facts = (
                <>
                  <p>{d.description}</p>
                  <p className="mono meta">
                    {d.totalMinutes} min · {d.estimatedCost} EUR · {d.difficulty}
                    {d.nutrition ? ` · ~${d.nutrition.kcal} kcal/serving` : ""}
                    {d.vegetarian ? " · vegetarian" : ""}
                  </p>
                  {d.missing.length > 0 && <p className="missing">You are missing: {d.missing.join(", ")}</p>}
                  {p.substitutions.length > 0 && (
                    <p className="subs">Swapped: {p.substitutions.map((s) => `${s.from} → ${s.to}`).join(", ")}</p>
                  )}
                  {d.allergens.length > 0 && <p className="allergens">Contains: {d.allergens.join(", ")}</p>}
                  <details>
                    <summary>Why this score</summary>
                    <ul className="reasons">
                      {d.reasons.map((r, j) => <li key={j}>{r}</li>)}
                    </ul>
                  </details>
                </>
              );
              const score = <span className="score" title="Match score out of 100">{Math.round(p.score * 100)}<small>/100</small></span>;
              return i === 0 ? (
                <article key={p.id} className="proposal-top">
                  {score}
                  <h3>{d.recipeName}</h3>
                  {facts}
                </article>
              ) : (
                <details key={p.id} className="proposal-row">
                  <summary>
                    <strong>{d.recipeName}</strong>
                    <span className="fineprint">{d.missing.length > 0 ? `${d.missing.length} missing` : "all in stock"}</span>
                    {score}
                  </summary>
                  {facts}
                </details>
              );
            })}
          </section>
        </div>
      )}

      {proof && <DepartmentFiles proof={proof} />}
      {proof && <TechnicalProof proof={proof} />}

      <details className="card">
        <summary>
          <strong>Timeline</strong>
          <span className="fineprint">{live ? "Updating live" : "Updating every 5 seconds"}</span>
        </summary>
        <ul className="timeline">
          {[...events].reverse().map((e, i) => (
            <li key={i}>
              <span className="mono">{new Date(e.created_at).toLocaleTimeString()}</span>{" "}
              {EVENT_TEXT[e.event_type] ?? e.event_type}
            </li>
          ))}
        </ul>
      </details>

      {isCaptain && !closed && (
        <button
          className="link"
          onClick={() => setConfirming("cancel")}
        >
          Cancel this operation
        </button>
      )}
    </main>
  );
}

function Ballots({ ballots, participants }: { ballots: VoteRow[]; participants: Participant[] }) {
  return (
    <ul className="ballots">
      {participants.map((p) => {
        const vote = ballots.find((b) => b.participant_id === p.id)?.vote;
        return (
          <li key={p.id} className={`ballot-${vote ?? "none"}`}>
            {p.display_name}
            <StateBadge
              state={vote === "approve" ? "completed" : vote === "reject" ? "failed" : vote === "abstain" ? "abstain" : "waiting"}
              label={vote === "approve" ? "Approve" : vote === "reject" ? "Reject" : vote === "abstain" ? "Abstain" : "Not yet"}
            />
          </li>
        );
      })}
    </ul>
  );
}
