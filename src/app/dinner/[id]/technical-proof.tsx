"use client";

import { useEffect, useState } from "react";
import StateBadge from "./state-badge";

type Dept = { number: number; name: string; state: string; detail: string; at: string | null };
type Run = {
  inngest_run_id: string;
  workflow_name: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  metadata: { attempt?: number } & Record<string, unknown>;
};
type Eval = { evaluation_type: string; score: number; reason: string; run_id: string; created_at: string };
type Incident = { payload: { department?: string; recipeName?: string; reason?: string }; created_at: string };
export type Proof = {
  variant: string | null;
  experiment: { variant: string; responses: number; positive: number }[];
  departments: Dept[];
  runs: Run[];
  evaluations: Eval[];
  incidents: Incident[];
  devServer: string | null;
};

export function useProof(id: string, token: string | undefined, everyMs: number): Proof | null {
  const [proof, setProof] = useState<Proof | null>(null);
  useEffect(() => {
    if (!token) return;
    let active = true;
    const load = async () => {
      const r = await fetch(`/api/dinner/${id}/proof`, {
        headers: { authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (r.ok && active) setProof(await r.json());
    };
    load();
    const t = setInterval(load, everyMs);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [id, token, everyMs]);
  return proof;
}

export default function TechnicalProof({ proof }: { proof: Proof }) {
  return (
    <details className="card proof">
      <summary>
        <strong>Technical Proof</strong>
        <span className="fineprint">{proof.runs.length} real Inngest runs, scores and incidents behind this dinner</span>
      </summary>
      {proof.devServer && <p className="fineprint">Run IDs link to the Inngest dashboard at {proof.devServer}.</p>}

      <h3>Workflow Runs</h3>
      <div className="table-scroll">
        <table className="data">
          <thead>
            <tr><th>Workflow</th><th>Status</th><th>Attempt</th><th>Run ID</th></tr>
          </thead>
          <tbody>
            {proof.runs.map((r) => (
              <tr key={r.inngest_run_id}>
                <td>{r.workflow_name}</td>
                <td><StateBadge state={r.status} label={r.status} /></td>
                <td className="mono">{r.metadata?.attempt ?? 0}</td>
                <td>
                  {proof.devServer ? (
                    <a href={`${proof.devServer}/runs/${r.inngest_run_id}`} target="_blank" rel="noreferrer" className="mono">
                      {r.inngest_run_id}
                    </a>
                  ) : (
                    <span className="mono">{r.inngest_run_id}</span>
                  )}
                </td>
              </tr>
            ))}
            {proof.runs.length === 0 && <tr><td colSpan={4} className="fineprint">No runs recorded yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <h3>Deterministic Evaluations</h3>
      <ul className="data-list">
        {proof.evaluations.map((e, i) => (
          <li key={i}>
            {e.evaluation_type}: <strong>{e.score}</strong> — {e.reason}
          </li>
        ))}
        {proof.evaluations.length === 0 && <li className="fineprint">No evaluations registered yet.</li>}
      </ul>

      <h3>Engine Experiment</h3>
      <p className="fineprint">
        This operation uses variant {proof.variant}. A favors available ingredients; B favors speed and preferences.
      </p>
      <ul className="data-list">
        {proof.experiment.map((e) => (
          <li key={e.variant}>
            Variant {e.variant}: {e.responses === 0 ? "no feedback yet" : `${e.positive} of ${e.responses} would cook it again`}
          </li>
        ))}
      </ul>

      {proof.incidents.length > 0 && (
        <>
          <h3>Incidents</h3>
          <ul className="data-list">
            {proof.incidents.map((inc, i) => (
              <li key={i} className="allergens">
                {inc.payload.department}: {inc.payload.recipeName} — {inc.payload.reason}
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}
