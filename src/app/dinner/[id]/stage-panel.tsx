"use client";

import type { ReactNode } from "react";
import StateBadge from "./state-badge";
import { Check, PenLine, Refrigerator, Search, Utensils, Vote } from "lucide-react";

const STAGES = [
  { name: "Stock", Icon: Refrigerator },
  { name: "Inspect", Icon: Search },
  { name: "Vote", Icon: Vote },
  { name: "Approve", Icon: PenLine },
  { name: "Eat", Icon: Utensils },
];

export function stageOf(status: string, hasIngredients: boolean): number {
  switch (status) {
    case "evaluating":
      return hasIngredients ? 1 : 0;
    case "proposals_ready":
      return hasIngredients ? 2 : 0;
    case "voting":
      return 2;
    case "voted":
      return 3;
    case "approved":
      return 4;
    default:
      return 0;
  }
}

// Answers three questions at any moment: where are we, what is happening, what do I do next.
export default function StagePanel({
  stage,
  cancelled,
  title,
  badge,
  yourTurn,
  children,
  footer,
}: {
  stage: number;
  cancelled: boolean;
  title: string;
  badge: { state: string; label: string };
  yourTurn: boolean;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section className={`stage ${cancelled ? "stage-cancelled" : `stage-${stage}`} ${yourTurn ? "stage-turn" : ""}`} aria-live="polite">
      <ol className="stepper">
        {STAGES.map(({ name, Icon }, i) => {
          const state = cancelled ? "todo" : i < stage || stage === 4 ? "done" : i === stage ? "now" : "todo";
          return (
            <li key={name} className={`step step-${state}`} aria-current={state === "now" ? "step" : undefined}>
              <Icon aria-hidden />
              <span className="step-name">{i + 1}. {name}</span>
              <span className="step-tag">
                {state === "done" && <Check aria-hidden />}
                {state === "done" ? "Done" : state === "now" ? "Now" : cancelled ? "Stopped" : i === stage + 1 ? "Next" : "Later"}
              </span>
            </li>
          );
        })}
      </ol>
      <div className="stage-body">
        <StateBadge state={badge.state} label={badge.label} className="stage-badge" />
        <h2>{title}</h2>
        {children}
      </div>
      {footer}
    </section>
  );
}
