"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { Proof } from "./technical-proof";

// Answers "what is happening, and who are we waiting for?" from recorded runs and
// department events, never from a timer pretending to be progress.

export type Activity = {
  badge: string;
  now: string;
  next: string;
  progress?: { value: number; text: string };
  // Work in progress (not a person's turn): the only case that can be "slow".
  working: boolean;
};

const SHORT_NAMES: Record<string, string> = {
  "Time Management Office": "Time",
  "Food Safety Department": "Food Safety",
  "Budget Control": "Budget",
};
const INSPECTIONS = ["inspect-safety", "inspect-time", "inspect-budget"];
const SCORING_COUNT = 5;
// Usually three candidates with three inspections each. Recipes that just became unsafe add
// more, so this only scales the bar and is never shown as a total.
const USUAL_INSPECTIONS = 9;

export const list = (names: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(names);

// What the departments are doing in the evaluation that is running right now.
export function evaluationActivity(proof: Proof | null, next: string): Activity {
  const run = proof?.runs.find((r) => r.workflow_name === "evaluate-recipes" && r.status === "running");
  if (!proof || !run) {
    return { badge: "Starting", now: "Collecting your latest changes", next: "30 recipes are scored against the fridge", working: true };
  }
  const since = new Date(run.started_at).getTime();
  const scored = proof.departments
    .slice(0, SCORING_COUNT)
    .filter((d) => d.state === "completed" && d.at && new Date(d.at).getTime() >= since).length;
  if (scored < SCORING_COUNT) {
    return {
      badge: "Scoring",
      now: "Scoring 30 recipes against your fridge",
      next: "Time, Food Safety and Budget inspect the best ones",
      progress: { value: scored / (SCORING_COUNT + USUAL_INSPECTIONS), text: "Usually under 30 seconds" },
      working: true,
    };
  }
  const inspections = proof.runs.filter(
    (r) => INSPECTIONS.includes(r.workflow_name) && new Date(r.started_at).getTime() >= since,
  );
  const done = inspections.filter((r) => r.status !== "running").length;
  const checking = proof.departments.filter((d) => SHORT_NAMES[d.name] && d.state === "running");
  const now =
    checking.length === 1
      ? `${SHORT_NAMES[checking[0].name]} is ${checking[0].detail}`
      : checking.length > 1
        ? `${list(checking.map((d) => SHORT_NAMES[d.name]))} are checking the best recipes`
        : done >= USUAL_INSPECTIONS
          ? "Putting the recipes on the table"
          : "Passing the best recipes to the inspectors";
  return {
    badge: "Inspecting",
    now,
    next,
    progress: {
      value: Math.min(1, (SCORING_COUNT + done) / (SCORING_COUNT + USUAL_INSPECTIONS)),
      text: `${done} ${done === 1 ? "inspection" : "inspections"} done · usually under 30 seconds`,
    },
    working: true,
  };
}

const SLOW_AFTER_MS = 45_000;

export default function LiveStatus({ activity }: { activity: Activity }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!activity.working) return;
    const t = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(t);
  }, [activity.working]);
  return (
    // The panel around it is a live region; this line changes too often to be read aloud.
    <div className="live" aria-live="off">
      <dl>
        <div className="live-now"><dt>Now</dt><dd>{activity.now}</dd></div>
        <div><dt>Next</dt><dd>{activity.next}</dd></div>
      </dl>
      {activity.progress && (
        <>
          <div className="live-bar"><span style={{ width: `${Math.round(activity.progress.value * 100)}%` }} /></div>
          <p className="fineprint">{activity.progress.text}</p>
        </>
      )}
      {slow && <p className="missing">Still working. This one is taking longer than usual, but nothing is lost.</p>}
    </div>
  );
}

export function TabTitle({ label }: { label: string }) {
  useEffect(() => {
    document.title = `${label} · EatOps`;
    return () => {
      document.title = "EatOps";
    };
  }, [label]);
  return null;
}

// ---------- Notices: only for changes that affect what the reader can do ----------

export type NoticeInput = { key: string; text: string; tone: "good" | "bad" | "turn" };
type Notice = NoticeInput & { id: number };

const NOTICE_MS = 7000;

// Takes everything that is true right now and announces what was not there before.
export function Notices({ current }: { current: NoticeInput[] }) {
  const [shown, setShown] = useState<Notice[]>([]);
  const seen = useRef<Set<string> | null>(null);
  const counter = useRef(0);
  const signature = current.map((n) => n.key).join("|");
  const latest = useRef(current);
  latest.current = current;

  useEffect(() => {
    const keys = latest.current;
    // Opening or reloading the page must not replay old news.
    if (seen.current === null) {
      seen.current = new Set(keys.map((n) => n.key));
      return;
    }
    const fresh = keys.filter((n) => !seen.current!.has(n.key)).map((n) => ({ ...n, id: ++counter.current }));
    if (fresh.length === 0) return;
    fresh.forEach((n) => seen.current!.add(n.key));
    // The same news twice in a row replaces the first one instead of piling up.
    setShown((s) => [...s.filter((x) => !fresh.some((n) => n.text === x.text)), ...fresh].slice(-3));
    for (const n of fresh) setTimeout(() => setShown((s) => s.filter((x) => x.id !== n.id)), NOTICE_MS);
  }, [signature]);

  return (
    <div className="notices" role="status">
      {shown.map((n) => (
        <p key={n.id} className={`notice tone-${n.tone}`}>
          <span>{n.text}</span>
          <button className="notice-close" aria-label="Dismiss" onClick={() => setShown((s) => s.filter((x) => x.id !== n.id))}>
            <X aria-hidden />
          </button>
        </p>
      ))}
    </div>
  );
}
