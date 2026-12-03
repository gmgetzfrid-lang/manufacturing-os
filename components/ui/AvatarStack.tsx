"use client";
// AvatarStack: the people on something, as overlapping faces (photo or
// initials, UserAvatar), then "+5" for the rest. Who is on a job reads
// faster as faces than as a list of names (design rule B5).
import React from "react";
import UserAvatar from "@/components/ui/UserAvatar";

export type StackPerson = { uid?: string | null; name?: string | null; email?: string | null };

export function AvatarStack({ people, max = 4, size = 28, label, className = "" }: {
  people: StackPerson[]; max?: number; size?: number;
  /** For screen readers: "4 people on this job". */
  label?: string;
  className?: string;
}) {
  if (people.length === 0) return null;
  const shown = people.slice(0, max);
  const more = people.length - shown.length;
  return (
    <span role="img" aria-label={label ?? `${people.length} ${people.length === 1 ? "person" : "people"}`} className={`inline-flex items-center ${className}`}>
      {shown.map((p, i) => (
        <span key={(p.uid ?? p.email ?? p.name ?? "") + i} aria-hidden className={`rounded-full ring-2 ring-[var(--color-surface)] ${i ? "-ml-2" : ""}`}>
          <UserAvatar uid={p.uid ?? undefined} name={p.name ?? undefined} email={p.email ?? undefined} size={size} />
        </span>
      ))}
      {more > 0 && (
        <span aria-hidden className="-ml-2 rounded-full ring-2 ring-[var(--color-surface)] grid place-items-center bg-[var(--color-surface-2)] text-[var(--color-text-muted)] text-caption font-semibold tabular-nums" style={{ width: size, height: size }}>
          +{more}
        </span>
      )}
    </span>
  );
}

export default AvatarStack;
