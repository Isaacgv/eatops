"use client";

import {
  Apple, ArrowLeftRight, Award, ChefHat, ClipboardCheck, Coins, Heart, PenLine, Refrigerator, ShieldAlert, Timer, Vote,
} from "lucide-react";
import { DEPARTMENT_FILES } from "@/lib/domain/departments";
import StateBadge, { lookOf } from "./state-badge";
import type { Proof } from "./technical-proof";

// Same order as DEPARTMENT_FILES.
const ICONS = [
  Refrigerator, ChefHat, Timer, ShieldAlert, Apple, Coins, Heart, ArrowLeftRight, ClipboardCheck, Vote, PenLine, Award,
];

// One mark per department, so progress is visible without scrolling to the full files.
export function DepartmentStrip({ proof }: { proof: Proof }) {
  const counts = ["completed", "running", "waiting", "blocked", "failed", "pending"]
    .map((state) => ({ state, count: proof.departments.filter((d) => d.state === state).length }))
    .filter((c) => c.count > 0);
  return (
    <div className="strip">
      <div className="strip-count">
        <strong>12 departments</strong>
        {counts.map((c) => <StateBadge key={c.state} state={c.state} label={`${c.count} ${lookOf(c.state).label.toLowerCase()}`} />)}
      </div>
      <ol className="strip-marks">
        {proof.departments.map((d) => {
          const { label, tone, Icon } = lookOf(d.state);
          return (
            <li key={d.number}>
              <a href={`#dept-${d.number}`} className={`mark tone-${tone}`} title={`${d.name}: ${label}`}>
                {d.number}
                <Icon aria-hidden className={d.state === "running" ? "spin" : undefined} />
                <span className="sr-only"> {d.name}: {label}</span>
              </a>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function DepartmentFiles({ proof }: { proof: Proof }) {
  return (
    <section className="files">
      <h2 className="section-title">The 12 Departments</h2>
      <p className="section-lead">Every color is the state of a real workflow run.</p>
      <div className="files-grid">
        {proof.departments.map((d, i) => {
          const file = DEPARTMENT_FILES[i];
          const Icon = ICONS[i];
          const run = proof.runs.find((r) => r.workflow_name === file.runs);
          return (
            <article key={d.number} id={`dept-${d.number}`} className={`file file-${lookOf(d.state).tone}`}>
              <div className="file-top">
                <span className="file-num">{d.number}</span>
                <Icon className="file-icon" aria-hidden />
              </div>
              <StateBadge state={d.state} className="file-state" />
              <h3>{d.name}</h3>
              <p>{d.state === "pending" ? `“${file.quote}”` : d.detail}</p>
              <details>
                <summary>What they do</summary>
                <p>{file.duty}</p>
                <p className="mono">
                  {file.runs} · {file.api}
                  {run && proof.devServer && (
                    <>
                      {" · "}
                      <a href={`${proof.devServer}/runs/${run.inngest_run_id}`} target="_blank" rel="noreferrer">see the run</a>
                    </>
                  )}
                </p>
              </details>
            </article>
          );
        })}
      </div>
    </section>
  );
}
