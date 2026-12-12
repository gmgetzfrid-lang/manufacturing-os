"use client";

// CodeBoxes: a 6-digit code as six boxes, one digit each (design rule F13).
// A phone shows its number keyboard; a paste, or the phone's own fill from a
// message, lands in all six; typing moves on by itself and Backspace steps
// back. It tells the form above every change and when the sixth digit is
// in; the form decides what a full code does (open at once, or wait for its
// button). Used for a shared link's code (app/share) and a project's crew
// code (a package's QR page).

import React, { useEffect, useRef, useState } from "react";

export default function CodeBoxes({ defaultValue = "", onChange, onDone, disabled = false, invalid = false, autoFocus = false, fit = false, label = "6-digit code", describedBy, className = "" }: {
  /** Digits already known (a code kept from last time). */
  defaultValue?: string;
  /** Every change: the digits in the boxes, in order. */
  onChange?: (code: string) => void;
  /** All six are in: typed, pasted, or filled in by the phone. */
  onDone?: (code: string) => void;
  disabled?: boolean;
  /** The code was refused: the boxes take the error color. */
  invalid?: boolean;
  /** Start in the first box (a screen that asks for the code and nothing else). */
  autoFocus?: boolean;
  /** Inside a narrow card: the boxes share the row (a 320 px phone has no
   *  room there for six boxes 44 px wide). */
  fit?: boolean;
  /** What the six boxes are called together, for a screen reader. */
  label?: string;
  describedBy?: string;
  className?: string;
}) {
  const [digits, setDigits] = useState<string[]>(() => {
    const kept = defaultValue.replace(/\D/g, "").slice(0, 6);
    return [0, 1, 2, 3, 4, 5].map((i) => kept[i] ?? "");
  });
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  useEffect(() => { if (autoFocus) refs.current[0]?.focus(); }, [autoFocus]);
  const set = (i: number, raw: string) => {
    const only = raw.replace(/\D/g, "");
    const next = [...digits];
    if (only.length > 1) {
      // Pasted, or the phone filled it from a message.
      for (let k = 0; k < 6 - i && k < only.length; k++) next[i + k] = only[k];
      refs.current[Math.min(5, i + only.length)]?.focus();
    } else {
      next[i] = only;
      if (only && i < 5) refs.current[i + 1]?.focus();
    }
    setDigits(next);
    const code = next.join("");
    onChange?.(code);
    if (/^\d{6}$/.test(code)) onDone?.(code);
  };
  // The boxes share the row and stop growing at their full size. Width 0 to
  // start from matters: a box with only a top width still asks its row for
  // that much, and six of them pushed a 320 px phone's card off the screen.
  const box = fit ? "w-0 flex-1 min-w-0 max-w-12 h-12 text-section" : "w-0 flex-1 min-w-0 max-w-11 sm:max-w-14 h-14 sm:h-16 text-[26px] sm:text-[30px]";
  return (
    <div className={`flex items-center ${fit ? "gap-1.5" : "gap-2 sm:gap-3"} ${className}`} role="group" aria-label={label} aria-describedby={describedBy}>
      {digits.map((v, i) => (
        <React.Fragment key={i}>
          {i === 3 && <span aria-hidden className={fit ? "w-0.5" : "w-1 sm:w-2"} />}
          <input
            ref={(el) => { refs.current[i] = el; }}
            value={v}
            onChange={(e) => set(i, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Backspace" && !digits[i] && i > 0) refs.current[i - 1]?.focus();
              if (e.key === "ArrowLeft" && i > 0) refs.current[i - 1]?.focus();
              if (e.key === "ArrowRight" && i < 5) refs.current[i + 1]?.focus();
            }}
            onFocus={(e) => e.currentTarget.select()}
            inputMode="numeric" pattern="[0-9]*" autoComplete={i === 0 ? "one-time-code" : "off"}
            maxLength={6} disabled={disabled}
            aria-label={`Digit ${i + 1}`} aria-invalid={invalid || undefined}
            className={`${box} text-center font-display tabular-nums font-semibold rounded-lg border bg-[var(--color-surface)] text-[var(--color-text)] disabled:opacity-60 ${invalid ? "border-[var(--state-overdue)]" : "border-[var(--color-border-control)]"}`}
          />
        </React.Fragment>
      ))}
    </div>
  );
}
