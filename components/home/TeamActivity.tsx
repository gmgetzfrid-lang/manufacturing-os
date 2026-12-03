"use client";

// Team activity: what other people did lately, face first. Each line is
// the person (their photo or initials), what they did and to what (a link
// when it can be opened), and when. Bad news (a hold, a missed step) gets a
// small red mark on the face. Looking and downloading aren't news and stay
// out; so does your own work. The whole log is on the Activity page.

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import UserAvatar from "@/components/ui/UserAvatar";
import { useRole } from "@/components/providers/RoleContext";
import { cachedProfile, onProfilesChanged } from "@/lib/userProfiles";
import { agoWords } from "@/components/cockpit/ui";
import { teamKey, loadTeamActivity, type TeamEntry } from "./homeData";
import { useKept } from "./useKept";
import { shortName } from "./needs";

const SHOW = 5;

function whenWords(at: string, now = new Date()): string {
  const t = new Date(at);
  if (Number.isNaN(t.getTime())) return "";
  if (t.toDateString() === now.toDateString()) return t.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return agoWords(at, now.getTime());
}

/** Other people's latest work, for Today (read once and kept). */
export function useTeamActivity(on: boolean) {
  const { activeOrgId, uid, userEmail } = useRole();
  const key = on && activeOrgId && uid ? teamKey(activeOrgId, uid) : null;
  return useKept<TeamEntry[]>(key, () => loadTeamActivity(activeOrgId as string, uid as string, userEmail));
}

export default function TeamActivity({ entries }: { entries: TeamEntry[] }) {
  // Names come in from the profile cache as the faces load.
  const [, bump] = useState(0);
  useEffect(() => onProfilesChanged(() => bump((n) => n + 1)), []);

  const rows = entries.slice(0, SHOW);
  if (!rows.length) return null;
  const nameOf = (e: TeamEntry) => {
    const p = e.who.uid ? cachedProfile(e.who.uid) : undefined;
    return shortName({ name: p?.displayName || e.who.name, email: p?.email || e.who.email }) || "Someone";
  };

  return (
    <section aria-labelledby="today-team-h" className="min-w-0">
      <div className="flex items-baseline gap-3 mb-3">
        <h2 id="today-team-h" className="font-display text-section font-semibold">Team activity</h2>
        <Link href="/activity" className="ml-auto inline-flex items-center gap-0.5 min-h-11 md:min-h-0 text-body font-medium text-[var(--color-accent-text)] hover:underline whitespace-nowrap">
          All activity<ChevronRight aria-hidden className="w-4 h-4" />
        </Link>
      </div>
      <div className="rounded-panel border border-[var(--color-border)] bg-[var(--color-surface)] px-4 shadow-[var(--shadow-card)]">
        <ol className="ui-stagger divide-y divide-[var(--color-border)]">
          {rows.map((e) => {
            const name = nameOf(e);
            return (
              <li key={e.id} className="flex items-start gap-3 py-3">
                <span className="relative shrink-0">
                  <UserAvatar uid={e.who.uid} name={e.who.name} email={e.who.email} size={32} title={name} />
                  {e.bad && <span aria-hidden className="absolute -right-0.5 -bottom-0.5 w-3 h-3 rounded-full bg-[var(--state-overdue)] shadow-[0_0_0_2px_var(--color-surface)]" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-reading leading-snug [overflow-wrap:anywhere]">
                    <span className="font-medium">{name}</span>{" "}{e.verb}
                    {e.label && (e.href
                      ? <>{" "}<Link href={e.href} className={`font-medium text-[var(--color-accent-text)] hover:underline ${e.label.length <= 18 ? "whitespace-nowrap" : ""}`}>{e.label}</Link></>
                      : <>{" "}<span className={`font-medium ${e.label.length <= 18 ? "whitespace-nowrap" : ""}`}>{e.label}</span></>)}
                  </p>
                  <p className="mt-0.5 text-caption text-[var(--color-text-muted)] tabular-nums">
                    {whenWords(e.at)}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
