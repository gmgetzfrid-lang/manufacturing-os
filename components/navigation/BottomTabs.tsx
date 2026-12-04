"use client";
// BottomTabs: on a phone, the five places people go every day sit under
// the thumb, the way a bank app or Reddit does it (design rule L7: at most
// five, each with its word, A4). Everything else is in the menu (top left).
// The current tab's pill slides to the tab you pick. The Inbox tab
// carries the bell's badge (useInboxBadge): a number for what waits on
// your decision, a dot for news; on phones it stands in for the bell.
// Projects carries the count of what waits on you in a project (a scan
// to review), as the side menu's Projects does.
//
// It sits under the page in the column (not over it), so nothing on the
// page hides under it; things pinned to the screen's bottom add
// --tabbar-h (globals.css) to stay above it.
import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, Briefcase, FileStack, Sparkles, Inbox, MailPlus } from "lucide-react";
import { useRole } from "@/components/providers/RoleContext";
import { useInboxBadge } from "@/hooks/useInboxBadge";
import { useTicketNotifications } from "@/hooks/useTicketNotifications";

type Tab = { href: string; label: string; icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>; also?: string[] };

const BASE: Tab[] = [
  { href: "/dashboard", label: "Home", icon: Home },
  { href: "/projects", label: "Projects", icon: Briefcase },
  { href: "/documents", label: "Docs", icon: FileStack, also: ["/checkouts", "/transmittals", "/packages"] },
  { href: "/assistant", label: "Ask", icon: Sparkles, also: ["/intelligence"] },
  { href: "/inbox", label: "Inbox", icon: Inbox },
];

export default function BottomTabs() {
  const pathname = usePathname() ?? "";
  const { uid, activeRole } = useRole();
  const { decisions, changed } = useInboxBadge();
  // Projects badges what waits on you in a project (a scan to review), as
  // the side menu's Projects does.
  const { sectionCounts } = useTicketNotifications();
  const inProjects = sectionCounts.projects.actionRequired;
  // Viewers and contractors have no Ask; their fourth daily place is
  // Drafting requests (the side menu's daily four).
  const tabs = React.useMemo(() => (activeRole === "Viewer" || activeRole === "Contractor")
    ? BASE.map((t) => (t.href === "/assistant" ? { href: "/requests", label: "Requests", icon: MailPlus } : t))
    : BASE, [activeRole]);
  const on = (t: Tab) => [t.href, ...(t.also ?? [])].some((p) => pathname === p || pathname.startsWith(p + "/"));

  const box = React.useRef<HTMLElement>(null);
  const pill = React.useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    const nav = box.current, p = pill.current;
    if (!nav || !p) return;
    const place = () => {
      const cur = nav.querySelector<HTMLElement>('a[aria-current="page"]');
      if (!cur) { p.style.opacity = "0"; return; }
      p.style.opacity = "1";
      p.style.width = `${Math.min(64, cur.offsetWidth - 8)}px`;
      p.style.transform = `translateX(${Math.round(cur.offsetLeft + cur.offsetWidth / 2 - Math.min(64, cur.offsetWidth - 8) / 2)}px)`;
    };
    place();
    const raf = requestAnimationFrame(() => p.classList.add("is-ready"));
    const ro = new ResizeObserver(place);
    ro.observe(nav);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [pathname, tabs]);

  if (!uid) return null;
  return (
    <nav ref={box} aria-label="Main"
      className="bottom-tabs md:hidden shrink-0 relative z-30 grid grid-cols-5 px-1 pt-1.5 pb-[calc(6px+env(safe-area-inset-bottom))] bg-[color-mix(in_srgb,var(--color-surface)_92%,transparent)] backdrop-blur-md border-t border-[var(--color-border)]">
      <span ref={pill} aria-hidden className="bottom-tabs-pill absolute left-0 top-1.5 h-8 rounded-full bg-[var(--color-accent-soft)] opacity-0 pointer-events-none" />
      {tabs.map((t) => {
        const cur = on(t);
        const Icon = t.icon;
        const inbox = t.href === "/inbox";
        const n = inbox ? decisions : t.href === "/projects" ? inProjects : 0;
        const dot = inbox && n === 0 && changed;
        return (
          <Link key={t.href} href={t.href} aria-current={cur ? "page" : undefined}
            aria-label={n > 0 ? `${t.label}, ${n} waiting on you` : dot ? `${t.label}, something new` : undefined}
            className={`ui-press relative z-[1] flex flex-col items-center gap-1 min-h-[52px] pt-1 text-caption font-semibold leading-none transition-colors ${cur ? "text-[var(--color-text)]" : "text-[var(--color-text-muted)]"}`}>
            <span className="relative grid place-items-center h-6">
              <Icon aria-hidden className={`w-6 h-6 transition-transform duration-300 [transition-timing-function:var(--ease-spring)] ${cur ? "scale-110" : ""}`} />
              {n > 0 && (
                <span aria-hidden className="absolute -top-1.5 left-[calc(50%+6px)] min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--state-overdue)] text-white text-caption font-bold leading-[18px] text-center tabular-nums shadow-[0_0_0_2px_var(--color-surface)]">
                  {n > 99 ? "99+" : n}
                </span>
              )}
              {dot && <span aria-hidden className="absolute -top-0.5 left-[calc(50%+8px)] w-2.5 h-2.5 rounded-full bg-[var(--color-current)] shadow-[0_0_0_2px_var(--color-surface)]" />}
            </span>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
