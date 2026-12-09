"use client";

// MapCrumbs: where you are on the site map, on its top-left corner.
//
// "Site › Crude Unit › Exchangers (40) › X-33": the pick's chain up to the
// site, each step one tap away (a tap flies there), with ← Back first once
// there is somewhere to go back to. It never wraps and never scrolls: when
// the chain doesn't fit, the middle folds into "…" (a small menu with the
// rest); Site and the last two stay. On a phone it's ←, …, and the pick.
// With nothing picked it is only a "Whole site" chip, and only once the
// view has moved off the whole site. A frosted pill like the map's other
// chips: never a dark slab on the light map (lesson 77).

import React from "react";
import { ArrowLeft } from "lucide-react";
import { useEscapeClose } from "@/hooks/useEscapeClose";

export interface Crumb { id: string; label: string }

const SITE: Crumb = { id: "__site__", label: "Site" };

type Entry = { kind: "crumb"; c: Crumb; current: boolean } | { kind: "more"; hidden: Crumb[] };

const pill = "rounded-full border border-[var(--color-border)] bg-[color-mix(in_srgb,var(--color-surface)_82%,transparent)] backdrop-blur-sm shadow-[var(--shadow-xs)]";
const crumbBase = "h-8 pointer-coarse:min-h-11 px-2 rounded-full text-body truncate transition-colors";
// New crumbs come in with a short fade and an 8 px slide (the bar drops
// in, a new step slides in from the left); at once with reduced motion.
const fade = "transition-[opacity,translate] duration-[160ms] ease-[var(--ease-out-quick)] starting:opacity-0 motion-reduce:transition-none";
const enterX = `${fade} starting:-translate-x-2`;
const enterY = `${fade} starting:-translate-y-2`;

export default function MapCrumbs({ chain, back, onBack, onCrumb, onSite, whole, onWhole, narrow, clear = 24, top = 12 }: {
  /** The pick's chain, top first, without the site; [] when the site
   *  itself is picked; null when nothing is. */
  chain: Crumb[] | null;
  /** Where Back goes, when there is somewhere. */
  back: Crumb | null;
  onBack: () => void;
  /** A crumb: pick it (the map flies there). */
  onCrumb: (id: string) => void;
  /** "Site": let go of the pick and frame the whole site. */
  onSite: () => void;
  /** Nothing picked and the view has moved off the whole site. */
  whole: boolean;
  onWhole: () => void;
  /** The site panel is phone-narrow (under 30rem). */
  narrow: boolean;
  /** How much of the map's width to leave clear (its two 12 px edges,
   *  plus whatever sits on the top-right corner). */
  clear?: number;
  /** How far down the map's top edge (px): 12, or under the phone's
   *  corner buttons when they leave no room beside them. */
  top?: number;
}) {
  const all = React.useMemo(() => (chain ? [SITE, ...chain] : []), [chain]);
  const key = all.map((c) => c.id).join("|");

  // Does the whole chain fit? A hidden copy says how wide it would be; the
  // map's box says how wide it may be. Both are read when their size
  // changes, never while drawing.
  const outer = React.useRef<HTMLDivElement | null>(null);
  const copy = React.useRef<HTMLDivElement | null>(null);
  const [natural, setNatural] = React.useState(0);
  const [boxW, setBoxW] = React.useState(Infinity);
  const shown = chain !== null;
  React.useEffect(() => {
    const box = outer.current?.parentElement, c = copy.current;
    if (!shown || !box || !c) return;
    const ro = new ResizeObserver(() => {
      setNatural(c.offsetWidth);
      setBoxW(box.clientWidth);
    });
    ro.observe(box);
    ro.observe(c);
    return () => ro.disconnect();
  }, [shown]);
  const fold = natural > boxW - clear;

  // The "…" menu belongs to the chain it opened on: a new pick closes it.
  const [menuFor, setMenuFor] = React.useState<string | null>(null);
  const menu = menuFor !== null && menuFor === key;
  useEscapeClose(() => setMenuFor(null), menu);
  React.useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => { if (!outer.current?.contains(e.target as Node)) setMenuFor(null); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [menu]);

  const entries: Entry[] = React.useMemo(() => {
    if (!all.length) return [];
    const last = all[all.length - 1];
    const crumb = (c: Crumb): Entry => ({ kind: "crumb", c, current: c === last });
    if (narrow) {
      const hidden = all.slice(0, -1);
      return hidden.length > 1 ? [{ kind: "more", hidden }, crumb(last)] : all.map(crumb);
    }
    if (!fold || all.length <= 3) return all.map(crumb);
    return [crumb(SITE), { kind: "more", hidden: all.slice(1, -2) }, ...all.slice(-2).map(crumb)];
  }, [all, narrow, fold]);

  const go = (c: Crumb) => { setMenuFor(null); if (c.id === SITE.id) onSite(); else onCrumb(c.id); };
  const said = chain ? `On the map: ${all.map((c) => c.label).join(", ")}` : "";

  return (
    <>
      <p className="sr-only" aria-live="polite">{said}</p>
      {chain ? (
        <div ref={outer} className="absolute left-3 z-20" style={{ top, maxWidth: `calc(100% - ${clear}px)` }}>
          <nav data-avoid aria-label="Where you are on the map" className={`${pill} ${enterY} flex items-center min-w-0 max-w-full overflow-hidden whitespace-nowrap p-0.5`}>
            {back && (
              <button type="button" onClick={onBack} aria-label={`Back to ${back.label}`} title={`Back to ${back.label} (Alt+←)`}
                className="ui-press shrink-0 grid place-items-center w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)]">
                <ArrowLeft aria-hidden className="w-4 h-4" />
              </button>
            )}
            <ol className="flex items-center min-w-0">
              {entries.map((e, i) => (
                <li key={e.kind === "more" ? "more" : e.c.id} className={`flex items-center ${e.kind === "crumb" && e.current ? "min-w-0" : "shrink-0"} ${enterX}`}>
                  {i > 0 && <span aria-hidden className="px-0.5 text-body text-[var(--color-text-faint)]">›</span>}
                  {e.kind === "more" ? (
                    <button type="button" onClick={() => setMenuFor(menu ? null : key)} aria-expanded={menu} aria-haspopup="menu"
                      aria-label={`${e.hidden.length} more: ${e.hidden.map((c) => c.label).join(", ")}`} title={e.hidden.map((c) => c.label).join(" › ")}
                      className={`${crumbBase} ui-press font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)] pointer-coarse:min-w-11`}>
                      …
                    </button>
                  ) : (
                    <button type="button" onClick={() => go(e.c)} title={e.c.label} aria-current={e.current ? "location" : undefined}
                      className={`${crumbBase} ${e.current
                        ? `font-semibold text-[var(--color-text)] min-w-0 ${narrow ? "max-w-[14ch]" : "max-w-[18ch]"}`
                        : "font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)] max-w-[16ch]"}`}>
                      {e.c.label}
                    </button>
                  )}
                </li>
              ))}
            </ol>
          </nav>
          {/* How wide the whole chain would be (never seen). */}
          <div ref={copy} aria-hidden className="invisible absolute left-0 top-0 w-max flex items-center whitespace-nowrap p-0.5 border pointer-events-none">
            {back && <span className="w-8 h-8 shrink-0" />}
            {all.map((c, i) => (
              <span key={c.id} className="flex items-center">
                {i > 0 && <span className="px-0.5 text-body">›</span>}
                <span className={`${crumbBase} inline-block ${c === all[all.length - 1] ? "font-semibold max-w-[18ch]" : "font-medium max-w-[16ch]"}`}>{c.label}</span>
              </span>
            ))}
          </div>
          {menu && (
            <div role="menu" aria-label="The rest of the path"
              className="ui-float ui-float-in absolute left-0 top-full mt-1.5 z-30 w-60 max-w-[calc(100vw-3rem)] origin-top-left rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-1">
              {(entries.find((e) => e.kind === "more") as Extract<Entry, { kind: "more" }> | undefined)?.hidden.map((c) => (
                <button key={c.id} type="button" role="menuitem" onClick={() => go(c)} title={c.label}
                  className="w-full flex items-center min-h-11 px-2.5 rounded-lg text-left text-body font-medium text-[var(--color-text)] hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)]">
                  <span className="truncate">{c.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : whole ? (
        <button type="button" data-avoid onClick={onWhole} title="Frame the whole site again" style={{ top }}
          className={`${pill} ${enterY} ui-press absolute left-3 z-20 h-8 pointer-coarse:min-h-11 px-3 text-body font-medium text-[var(--color-text)] hover:border-[var(--color-border-strong)]`}>
          Whole site
        </button>
      ) : null}
    </>
  );
}
