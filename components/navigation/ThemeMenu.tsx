"use client";

// ThemeMenu: the "You" menu at the top bar's right end, shown as your
// avatar: light/dark, row density, the colors (the pair that sets the mood
// plus the one action color; see PalettePicker) and your profile. Settings
// live in the account menu, never in the top bar's row of buttons or the
// bottom tabs (design rule L7).

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Sun, Moon, Rows3, Rows4, UserRound } from "lucide-react";
import { useRole } from "@/components/providers/RoleContext";
import UserAvatar from "@/components/ui/UserAvatar";
import { useDensity } from "@/components/navigation/DensityToggle";
import { useTheme } from "@/components/providers/ThemeProvider";
import PalettePicker from "@/components/branding/PalettePicker";

export default function ThemeMenu() {
  const { mode, palette, toggleMode, setPalette, paletteLocked } = useTheme();
  const { uid, userEmail } = useRole();
  const { density, set: setDensity } = useDensity();
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number }>({ top: 0, right: 0 });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const openMenu = () => {
    if (btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const w = Math.min(360, window.innerWidth - 16);
      setPos({ top: r.bottom + 8, right: Math.max(8, Math.min(window.innerWidth - r.right, window.innerWidth - w - 8)) });
    }
    setOpen((v) => !v);
  };

  return (
    <>
      <button
        ref={btnRef}
        onClick={openMenu}
        title="You: appearance and profile"
        aria-label="You: appearance and profile"
        aria-expanded={open}
        className="relative w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 inline-flex items-center justify-center rounded-full hover:bg-[var(--color-surface-2)] transition-colors"
      >
        <UserAvatar uid={uid ?? undefined} email={userEmail ?? undefined} size={30} />
      </button>

      {open && typeof document !== "undefined" && createPortal(
        <>
          <div className="fixed inset-0 z-[300]" onClick={() => setOpen(false)} />
          <div
            className="fixed z-[310] w-[min(360px,calc(100vw-16px))] max-h-[calc(100vh-80px)] overflow-y-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] shadow-lg ring-1 ring-black/5 p-3 animate-in fade-in zoom-in-95 duration-150 origin-top-right"
            style={{ top: pos.top, right: pos.right }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 mb-3 pb-3 border-b border-[var(--color-border)]">
              <UserAvatar uid={uid ?? undefined} email={userEmail ?? undefined} size={40} />
              <div className="min-w-0 flex-1">
                <div className="text-body font-semibold truncate">{userEmail ?? "You"}</div>
                <Link href="/profile" onClick={() => setOpen(false)} className="inline-flex items-center gap-1.5 min-h-9 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-link)] hover:underline">
                  <UserRound aria-hidden className="w-4 h-4" /> Your profile
                </Link>
              </div>
            </div>
            <div className="text-body font-medium text-[var(--color-text-faint)] mb-2">Appearance</div>

            {/* Light / Dark segmented toggle */}
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-[var(--color-surface-2)] border border-[var(--color-border)]">
              <button
                onClick={() => mode !== "light" && toggleMode()}
                className={`inline-flex items-center justify-center gap-1.5 py-1.5 pointer-coarse:py-2.5 rounded-lg text-caption font-medium transition-colors ${mode === "light" ? "bg-[var(--color-surface)] text-[var(--color-text)] shadow-sm" : "text-[var(--color-text-muted)]"}`}
              >
                <Sun className="w-3.5 h-3.5" /> Light
              </button>
              <button
                onClick={() => mode !== "dark" && toggleMode()}
                className={`inline-flex items-center justify-center gap-1.5 py-1.5 pointer-coarse:py-2.5 rounded-lg text-caption font-medium transition-colors ${mode === "dark" ? "bg-[var(--color-surface)] text-[var(--color-text)] shadow-sm" : "text-[var(--color-text-muted)]"}`}
              >
                <Moon className="w-3.5 h-3.5" /> Dark
              </button>
            </div>

            <div className="text-body font-medium text-[var(--color-text-faint)] mt-3 mb-2">Rows</div>
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-[var(--color-surface-2)] border border-[var(--color-border)]">
              {(["comfortable", "compact"] as const).map((d) => (
                <button key={d} type="button" aria-pressed={density === d} onClick={() => setDensity(d)}
                  className={`inline-flex items-center justify-center gap-1.5 py-1.5 pointer-coarse:py-2.5 rounded-lg text-caption font-medium transition-colors ${density === d ? "bg-[var(--color-surface)] text-[var(--color-text)] shadow-sm" : "text-[var(--color-text-muted)]"}`}>
                  {d === "comfortable" ? <Rows3 className="w-3.5 h-3.5" /> : <Rows4 className="w-3.5 h-3.5" />} {d === "comfortable" ? "Roomy" : "Compact"}
                </button>
              ))}
            </div>

            <div className="mt-3 pt-3 border-t border-[var(--color-border)]">
              <div className="text-body font-medium text-[var(--color-text-faint)] mb-2">Colors</div>
              <PalettePicker value={palette} onChange={setPalette}
                lockedNote={paletteLocked ? "Your workspace sets these colors. An admin can change them in Branding." : undefined} />
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  );
}
