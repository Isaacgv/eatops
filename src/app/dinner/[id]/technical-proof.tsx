"use client";

import { useEffect, useState } from "react";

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
type Proof = {
  variant: string | null;
  experiment: { variant: string; responses: number; positive: number }[];
  departments: Dept[]; runs: Run[]; evaluations: Eval[]; incidents: Incident[]; devServer: string };

export default function TechnicalProof({ id, token }: { id: string; token: string }) {
  const [proof, setProof] = useState<Proof | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const r = await fetch(`/api/dinner/${id}/proof`, {
        headers: { authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (r.ok && active) setProof(await r.json());
    };
    load();
    const t = setInterval(load, 3000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [id, token]);

  if (!proof) return null;

  return (
    <section className="card proof">
      <h2>Technical Proof — Workflow Inspector</h2>
      <p className="fineprint">
        Real Inngest executions for this operation. Run IDs link to the dashboard at {proof.devServer}.
      </p>

      <h3>The 12 Departments</h3>
      <div className="dept-grid">
        {proof.departments.map((d) => (
          <div key={d.number} className={`dept dept-${d.state}`}>
            <div className="dept-head">
              <span className="dept-num mono">{String(d.number).padStart(2, "0")}</span>
              <strong>{d.name}</strong>
            </div>
            <span className="stamp dept-state">{d.state}</span>
            <p className="fineprint">{d.detail}</p>
          </div>
        ))}
      </div>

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
                <td className={`run-${r.status}`}>{r.status}</td>
                <td className="mono">{r.metadata?.attempt ?? 0}</td>
                <td>
                  <a href={`${proof.devServer}/runs/${r.inngest_run_id}`} target="_blank" rel="noreferrer" className="mono">
                    {r.inngest_run_id.slice(0, 14)}…
                  </a>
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
    </section>
  );
}
