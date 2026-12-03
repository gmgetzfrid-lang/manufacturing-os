"use client";

// One read for a Today section: the last answer at once (lib/warmLoads
// keeps it per workspace and account), then a fresh read behind it. A read
// that fails keeps the last answer; with none, it says so.

import { useEffect, useState } from "react";
import { sharedLoad, lastLoaded } from "@/lib/warmLoads";

export function useKept<T>(key: string | null, load: () => Promise<T>, maxAgeMs = 15_000): { data: T | undefined; error: unknown; loading: boolean } {
  const [got, setGot] = useState<{ key: string; v: T } | null>(null);
  const [failed, setFailed] = useState<{ key: string; e: unknown } | null>(null);
  const data = got && got.key === key ? got.v : lastLoaded<T>(key);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    sharedLoad(key, load, { maxAgeMs }).then(
      (v) => { if (alive) { setGot({ key, v }); setFailed(null); } },
      (e) => { if (alive) setFailed({ key, e }); },
    );
    return () => { alive = false; };
    // `load` is a fresh closure each render; the key names what it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, maxAgeMs]);
  const error = failed && failed.key === key ? failed.e : null;
  return { data, error, loading: !!key && data === undefined && !error };
}
