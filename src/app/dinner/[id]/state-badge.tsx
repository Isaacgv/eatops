import { ArrowRight, Ban, Check, CircleDashed, Hourglass, LoaderCircle, Minus, OctagonAlert, X, type LucideIcon } from "lucide-react";

// One look per state across the whole page. Icon and label always go together, so a state
// never depends on color alone.
const LOOKS: Record<string, { label: string; tone: string; Icon: LucideIcon }> = {
  pending: { label: "Not started", tone: "idle", Icon: CircleDashed },
  running: { label: "Working", tone: "busy", Icon: LoaderCircle },
  waiting: { label: "Waiting", tone: "busy", Icon: Hourglass },
  completed: { label: "Cleared", tone: "good", Icon: Check },
  blocked: { label: "Blocked", tone: "bad", Icon: OctagonAlert },
  failed: { label: "Refused", tone: "bad", Icon: X },
  turn: { label: "Your turn", tone: "turn", Icon: ArrowRight },
  abstain: { label: "Abstain", tone: "idle", Icon: Minus },
  cancelled: { label: "Cancelled", tone: "idle", Icon: Ban },
};

export const lookOf = (state: string) => LOOKS[state] ?? LOOKS.pending;

export default function StateBadge({ state, label, className = "" }: { state: string; label?: string; className?: string }) {
  const { label: fallback, tone, Icon } = lookOf(state);
  return (
    <span className={`state tone-${tone} ${className}`}>
      <Icon aria-hidden className={state === "running" ? "spin" : undefined} />
      {label ?? fallback}
    </span>
  );
}
