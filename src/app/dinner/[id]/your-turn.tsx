"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";

// Marks the buttons in the panel that the bar repeats once they scroll out of sight.
export const TURN_ACTIONS = "data-turn-actions";

// The panel holds the decision. When the reader has scrolled away from it, the same buttons
// follow along at the bottom, without covering the recipes needed to decide.
export function ActionBar({ step, title, children }: { step: string; title: string; children: ReactNode }) {
  const [away, setAway] = useState(false);
  useEffect(() => {
    const buttons = document.querySelector(`.stage [${TURN_ACTIONS}]`);
    if (!buttons) return setAway(false);
    const observer = new IntersectionObserver(([entry]) => setAway(!entry.isIntersecting));
    observer.observe(buttons);
    return () => observer.disconnect();
  }, [step]);
  if (!away) return null;
  return (
    <section className="action-bar" aria-label="Your turn">
      <p>
        <span className="state tone-turn"><ArrowRight aria-hidden />Your turn</span>
        <strong>{title}</strong>
      </p>
      <div className="actions">{children}</div>
    </section>
  );
}

// Only for steps that cannot be undone. The native dialog handles focus, Escape and the backdrop.
export function ConfirmDialog({
  title,
  confirm,
  dismiss,
  danger = false,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  confirm: string;
  dismiss: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="confirm"
      aria-labelledby="confirm-title"
      onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}
    >
      <div className="confirm-body">
        <h2 id="confirm-title">{title}</h2>
        {children}
        <div className="actions">
          {/* First in order, so the safe choice gets the focus. */}
          <button onClick={() => ref.current?.close()}>{dismiss}</button>
          <button className={danger ? "danger" : "primary"} onClick={() => { onConfirm(); ref.current?.close(); }}>{confirm}</button>
        </div>
      </div>
    </dialog>
  );
}
