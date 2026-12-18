"use client";

// useMayAdd - may the person signed in add a new document to this library
// (in this folder)? The one shared check (lib/libraryAddRule.ts), for every
// place a library is picked to put a file in, so the answer is said there
// and not only when the add is refused. Null while it's being asked, and
// when no library is picked yet.

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { mayAddTo, type AddAnswer } from "@/lib/libraryAddRule";
import { useRole } from "@/components/providers/RoleContext";

export function useMayAdd(orgId: string | null | undefined, libraryId: string | null | undefined, folderId?: string | null): AddAnswer | null {
  const { uid, roles } = useRole();
  const key = orgId && libraryId && uid ? `${orgId}|${libraryId}|${folderId ?? ""}|${uid}|${roles.join(",")}` : "";
  // Kept with what was asked: an answer for another library is no answer here.
  const [got, setGot] = useState<(AddAnswer & { key: string }) | null>(null);
  useEffect(() => {
    if (!key || !orgId || !libraryId || !uid) return;
    let on = true;
    void mayAddTo(supabase, libraryId, folderId ?? null, { uid, orgId, roles }).then((a) => { if (on) setGot({ ...a, key }); });
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key is made of every input
  }, [key]);
  return got && got.key === key ? got : null;
}
