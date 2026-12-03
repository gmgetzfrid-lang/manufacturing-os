"use client";

// UndoToastHost — renders the stack of undoable-action toasts in a
// fixed corner. Each toast confirms what happened and offers Undo.
// Intentionally quiet (bottom-center, auto-dismiss) so it informs
// without nagging.

import React from "react";
import { CheckCircle2, RotateCcw, X as XIcon, AlertTriangle, Info } from "lucide-react";
import type { UndoableToast } from "./useUndoableActions";

export default function UndoToastHost({
  toasts, onUndo, onDismiss,
}: {
  toasts: UndoableToast[];
  onUndo: (t: UndoableToast) => void;
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    // Above the phone's bottom tabs (--tabbar-h), clear of the thumb.
    <div className="fixed bottom-[calc(1rem_+_var(--tabbar-h,0px))] left-1/2 -translate-x-1/2 z-[280] flex flex-col items-center gap-2 pointer-events-none">
      {toasts.map((t) => {
        const Icon = t.tone === "warning" ? AlertTriangle : t.tone === "success" ? CheckCircle2 : Info;
        const accent = t.tone === "warning" ? "text-[var(--state-held)]" : t.tone === "success" ? "text-[var(--state-released)]" : "text-[var(--color-ink-muted)]";
        return (
          <div key={t.id} className="pointer-events-auto flex items-center gap-3 bg-[var(--color-ink)] text-[var(--color-ink-fg)] rounded-xl shadow-2xl ring-1 ring-[var(--color-ink-line)] pl-3 pr-2 py-2 max-w-md animate-[toastin_.15s_ease-out]">
            <Icon className={`w-4 h-4 shrink-0 ${accent}`} />
            <span className="text-body font-medium flex-1 min-w-0">{t.message}</span>
            {t.undo && (
              <button
                onClick={() => onUndo(t)}
                className="inline-flex items-center gap-1 text-caption font-medium text-[var(--color-ink-fg)] bg-[var(--color-ink-2)] hover:bg-[var(--color-ink-line)] px-2.5 py-1 pointer-coarse:min-h-11 rounded-lg transition-colors shrink-0"
              >
                <RotateCcw className="w-3 h-3" /> Undo
              </button>
            )}
            <button onClick={() => onDismiss(t.id)} className="ui-hit p-1 rounded hover:bg-[var(--color-ink-2)] text-[var(--color-ink-muted)] shrink-0" title="Dismiss" aria-label="Dismiss">
              <XIcon className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
      <style jsx>{`@keyframes toastin { from { transform: translateY(8px); opacity: 0 } to { transform: translateY(0); opacity: 1 } }`}</style>
    </div>
  );
}
