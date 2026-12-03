"use client";

// Many small lists at once (the Inbox's "your queue"): each group is its
// name with a colored dot and its count, then its rows on one white card,
// each an icon tile (what kind of thing; red when late), the item, one
// line of detail and its age or date, and the row's button. A link under
// the card opens the rest. Two columns of groups from a laptop up, one on
// a phone (filled top to bottom, no gaps); on a phone a row's button sits
// under its text so the item's name keeps the whole width.

import React from "react";
import Link from "next/link";
import HelpTooltip from "@/components/ui/HelpTooltip";
import { link } from "./ui";
import { Tile, RowBody, listCard, toneDot, type ListTone } from "./ListBits";
import { QUEUE_ICON } from "./inboxKinds";
import { ListTodo } from "lucide-react";

export interface GroupRow {
  key: string;
  item: React.ReactNode;
  detail?: React.ReactNode;
  when?: React.ReactNode;
  action?: React.ReactNode;
  late?: boolean;
}

export interface Group {
  key: string;
  title: string;
  count: number;
  help?: React.ReactNode;
  /** Kept for older callers; not drawn (the tile shows what it is). */
  icon?: React.ReactNode;
  /** The group's tone: late items red, waiting amber. */
  tone?: "bad" | "warn";
  rows: GroupRow[];
  more?: { href: string; label: string };
}

const toneOf = (g: Group): ListTone => (g.tone === "bad" ? "overdue" : g.tone === "warn" ? "held" : "main");

export default function GroupedTable({ groups, label }: { groups: Group[]; label: string }) {
  const shown = groups.filter((g) => g.rows.length > 0);
  if (shown.length === 0) return null;
  return (
    <div role="list" aria-label={label} className="lg:columns-2 gap-x-6">
      {shown.map((g) => {
        const tone = toneOf(g);
        const Icon = QUEUE_ICON[g.key] ?? ListTodo;
        return (
          <section key={g.key} role="listitem" aria-labelledby={`q-${g.key}`} className="min-w-0 break-inside-avoid pb-6 last:pb-0">
            <h3 id={`q-${g.key}`} className="flex items-center gap-2 min-h-8 mb-2 text-reading font-semibold text-[var(--color-text)]">
              <span aria-hidden className="w-2 h-2 rounded-full shrink-0" style={{ background: toneDot(tone) }} />
              <span className="min-w-0">{g.title}</span>
              <span className={`shrink-0 text-body tabular-nums ${g.tone === "bad" ? "font-semibold text-[var(--state-overdue-text)]" : g.tone === "warn" ? "font-semibold text-[var(--state-held-text)]" : "font-normal text-[var(--color-text-muted)]"}`}>{g.count.toLocaleString()}</span>
              {g.help && <HelpTooltip>{g.help}</HelpTooltip>}
            </h3>
            <ul className={`${listCard} divide-y divide-[var(--color-border)]`}>
              {g.rows.map((r) => (
                <li key={r.key} className="ui-spot relative">
                  <RowBody
                    className="!py-2.5"
                    tile={<Tile size="sm" tone={r.late ? "overdue" : tone} icon={Icon} />}
                    title={<div className="min-w-0 [&_a]:font-medium">{r.item}</div>}
                    detail={r.detail}
                    when={r.when}
                    action={r.action}
                  />
                </li>
              ))}
            </ul>
            {g.more && (
              <p className="mt-2 text-body"><Link href={g.more.href} className={`ui-hit font-medium ${link}`}>{g.more.label}</Link></p>
            )}
          </section>
        );
      })}
    </div>
  );
}
