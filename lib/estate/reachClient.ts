// lib/estate/reachClient.ts — read and set what documents cover (lib/estate/reach)
// under RLS: a person's settings, rules and comparison pairs, all as
// estate_edges rows drawn by a person (origin "human", applied).

import { supabase } from "@/lib/supabase";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { COVERS, APPLIES, COMPARES, reachFromNode, reachNode, typeFromNode, typeNode, REACH_INFO, type Reach, type AppliesRule } from "./reach";

type Actor = { userId: string | null; name: string | null };
interface Row { id: string; a: string; b: string; type: string; status: string }

export interface ReachSettings {
  /** "lib:x" | "folder:x" | "doc:x" → what a person set there. */
  settings: Map<string, Reach>;
  rules: AppliesRule[];
  /** Another facility's document → ours on the same topic. */
  compares: Array<{ theirs: string; ours: string }>;
}

const missing = (m: string | null) => !!m && /does not exist|schema cache|42P01/i.test(m);

/** Every setting, rule and pair in the org (every row, not the first 1,000). */
export async function loadReachSettings(orgId: string): Promise<ReachSettings> {
  const { rows, error } = await fetchAllRows<Row>((from, to) => supabase.from("estate_edges")
    .select("id, a, b, type, status").eq("org_id", orgId).eq("status", "applied")
    .in("type", [COVERS, APPLIES, COMPARES]).order("id").range(from, to));
  if (error && !missing(error)) throw new Error(error);
  return settingsFromRows(rows);
}

export function settingsFromRows(rows: Array<{ a: string; b: string; type: string }>): ReachSettings {
  const settings = new Map<string, Reach>();
  const rules: AppliesRule[] = [];
  const compares: Array<{ theirs: string; ours: string }> = [];
  for (const r of rows) {
    if (r.type === COVERS) { const x = reachFromNode(r.b); if (x) settings.set(r.a, x); }
    else if (r.type === APPLIES) { const c = typeFromNode(r.b); if (c) rules.push({ subject: r.a, category: c }); }
    else if (r.type === COMPARES && r.a.startsWith("doc:") && r.b.startsWith("doc:")) compares.push({ theirs: r.a, ours: r.b });
  }
  return { settings, rules, compares };
}

const stamp = (actor: Actor) => ({
  origin: "human", tier: "provable", confidence: 1, status: "applied",
  created_by: actor.userId, created_by_name: actor.name,
  decided_by: actor.userId, decided_by_name: actor.name, decided_at: new Date().toISOString(),
});

/** Say what a library, folder or document covers; null goes back to what
 *  it takes from above. One setting per thing. */
export async function setReach(orgId: string, subject: string, reach: Reach | null, actor: Actor, label: string): Promise<void> {
  if (!reach) {
    const { error } = await supabase.from("estate_edges").delete().eq("org_id", orgId).eq("a", subject).eq("type", COVERS);
    if (error) throw new Error(error.message);
    return;
  }
  // The new setting goes in first, then the old one comes off. It used to
  // delete first: when the insert then failed, the thing was left with no
  // setting and fell back to its guess.
  const { error } = await supabase.from("estate_edges").upsert({
    org_id: orgId, a: subject, b: reachNode(reach), type: COVERS, ...stamp(actor),
    summary: `${actor.name ?? "Someone"} said ${label} covers: ${REACH_INFO[reach].label.toLowerCase()}`, evidence: {},
  }, { onConflict: "org_id,a,b,type" });
  if (error) throw new Error(error.message);
  const { error: delErr } = await supabase.from("estate_edges").delete().eq("org_id", orgId).eq("a", subject).eq("type", COVERS).neq("b", reachNode(reach));
  if (delErr) throw new Error(delErr.message);
}

/** Say which equipment types a section, document or library governs:
 *  exactly these, the rest taken off. */
export async function setRules(orgId: string, subject: string, categories: string[], actor: Actor, label: string): Promise<void> {
  const { data, error } = await supabase.from("estate_edges").select("id, b").eq("org_id", orgId).eq("a", subject).eq("type", APPLIES);
  if (error) throw new Error(error.message);
  const want = new Set(categories.map((c) => typeNode(c)));
  const have = ((data as Array<{ id: string; b: string }> | null) ?? []).filter((r) => r.b.startsWith("etype:"));
  const drop = have.filter((r) => !want.has(r.b)).map((r) => r.id);
  if (drop.length) { const { error: e } = await supabase.from("estate_edges").delete().in("id", drop); if (e) throw new Error(e.message); }
  const add = [...want].filter((b) => !have.some((r) => r.b === b));
  if (!add.length) return;
  const { error: e2 } = await supabase.from("estate_edges").upsert(add.map((b) => ({
    org_id: orgId, a: subject, b, type: APPLIES, ...stamp(actor),
    summary: `${actor.name ?? "Someone"} said ${label} applies to every ${typeFromNode(b)}`, evidence: {},
  })), { onConflict: "org_id,a,b,type" });
  if (e2) throw new Error(e2.message);
}

/** Pair another facility's document with ours on the same topic, or take
 *  the pair off. */
export async function setCompare(orgId: string, theirs: string, ours: string, on: boolean, actor: Actor, labels: { theirs: string; ours: string }): Promise<void> {
  if (!on) {
    const { error } = await supabase.from("estate_edges").delete().eq("org_id", orgId).eq("a", theirs).eq("b", ours).eq("type", COMPARES);
    if (error) throw new Error(error.message);
    return;
  }
  const { error } = await supabase.from("estate_edges").upsert({
    org_id: orgId, a: theirs, b: ours, type: COMPARES, ...stamp(actor),
    summary: `${labels.theirs} (another facility's) is compared with our ${labels.ours}`, evidence: {},
  }, { onConflict: "org_id,a,b,type" });
  if (error) throw new Error(error.message);
}
