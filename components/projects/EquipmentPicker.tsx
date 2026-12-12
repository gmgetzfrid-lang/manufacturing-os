"use client";

// EquipmentPicker: the equipment a work order is on, picked from the
// project's unit. Set on the work order (the task); its steps take it from
// there. On a work order card and in the step panel (which sets its work
// order).
//
//   - No unit on the project yet: the owner, a co-owner or an admin picks it
//     first, then goes straight on to the equipment.
//   - Everyone who can edit the schedule picks from the unit's list.
//   - Not in the list: an admin adds it there and then (name, unit, ID,
//     checked against what's there so nothing is added twice) and it's linked;
//     anyone else asks an admin, and the ask stays on the work order until
//     it's answered.

import React, { useEffect, useMemo, useState } from "react";
import { Wrench, Loader2, Plus, Search, Check, AlertTriangle, Send, X, Ban, CircleAlert } from "lucide-react";
import type { Milestone } from "@/types/schema";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/Modal";
import { useRole } from "@/components/providers/RoleContext";
import { useToast } from "@/components/providers/ToastProvider";
import { useEquipmentScope } from "@/components/projects/EquipmentScope";
import { useEquipmentRegistry, noteEquipmentSaved } from "@/components/projects/equipmentData";
import { equipmentOf, EQUIP_NONE } from "@/lib/findings";
import { setupOrders, proposeTag, setProjectUnit, setWorkOrderEquipment, addToRegistry, requestEquipment, clearEquipmentRequest, unitName, drawnNamesForId, renameEquipment, EQUIPMENT_CHANGED, type UnitChoice, type DrawnName } from "@/lib/projectEquipment";
import { invalidateAssetCache } from "@/lib/assets";
import { searchFilter } from "@/lib/fuzzySearch";
import { nameKey, plainName, scheduleId, sameEquipmentId, linkedLabel, checkNew, unitEquipment, sameNameElsewhere, requestOf, equipmentLabel, descriptionFrom, type PickAsset } from "@/lib/equipmentPick";
import { splitTag } from "@/lib/codebook";
import { sayError } from "@/components/projects/sayError";

const btn = "inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--color-accent)] hover:bg-[var(--color-accent-hover)] text-[var(--color-accent-fg)] text-body font-medium px-3.5 h-10 pointer-coarse:h-11 shadow-sm disabled:opacity-50";
const quiet = "inline-flex items-center justify-center gap-1.5 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-2)] text-body font-medium text-[var(--color-text)] px-3 h-10 pointer-coarse:h-11 disabled:opacity-50";
const LBL = "block text-body font-medium text-[var(--color-text-muted)]";
// A suggestion read off the work order: ringed in ink, a tap links it.
const hit = "w-full flex items-center gap-2 rounded-xl border-2 border-[var(--color-text)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-2)] px-3 min-h-12 text-left";
const field = "h-10 pointer-coarse:h-11 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 text-body text-[var(--color-text)]";

/** "E-26 (5530.19)" on top, what it is underneath. */
function AssetText({ a }: { a: PickAsset }) {
  const id = a.code?.trim() || (a.tag.match(/\(([^)]+)\)/)?.[1] ?? "");
  return (
    <span className="flex-1 min-w-0">
      <span className="block text-body text-[var(--color-text)]"><b className="font-display tabular-nums">{plainName(a.tag)}</b>{id ? <span className="font-display tabular-nums text-[var(--color-text-muted)]"> ({id})</span> : <span className="text-caption text-[var(--color-text-muted)]"> · no ID</span>}</span>
      {a.description?.trim() && <span className="block text-caption text-[var(--color-text-muted)] truncate">{a.description.trim()}</span>}
    </span>
  );
}

/** The work order a step belongs to (the step itself when it is one). */
function ownerOf(m: Milestone, milestones: Milestone[]): Milestone {
  const owners = new Set(setupOrders(milestones).map((o) => o.owner.id));
  const byId = new Map(milestones.filter((x) => x.id).map((x) => [x.id!, x]));
  const seen = new Set<string>();
  for (let x: Milestone | undefined = m; x && x.id && !seen.has(x.id); x = x.parentId ? byId.get(x.parentId) : undefined) {
    seen.add(x.id);
    if (owners.has(x.id)) return x;
  }
  return m;
}

/** The equipment line on a work order card or step: what it's on, tap to
 *  change. Nothing outside a project's schedule. */
export function EquipmentField({ milestone, milestones, compact }: { milestone: Milestone; milestones: Milestone[]; compact?: boolean }) {
  const scope = useEquipmentScope();
  const { data } = useEquipmentRegistry(scope?.orgId, scope?.projectId ?? "");
  const [open, setOpen] = useState(false);
  const byId = useMemo(() => new Map(milestones.filter((x) => x.id).map((x) => [x.id!, x])), [milestones]);
  if (!scope) return null;
  const eq = equipmentOf(milestone, byId);
  const none = (milestone.attributes ?? {})[EQUIP_NONE] === true;
  const ask = requestOf(milestone) ?? requestOf(ownerOf(milestone, milestones));
  const asset = eq?.assetId ? data?.registry.find((a) => a.id === eq.assetId) : undefined;
  const label = asset ? linkedLabel(asset, eq?.tag)
    : ask ? `${ask.tag} · asked for`
      : eq ? `${eq.tag} · not linked`
        : none ? "No equipment" : "Equipment";
  const tone = asset ? "border-[var(--color-border-strong)] text-[var(--color-text)]"
    : ask ? "border-[var(--color-border)] text-[var(--state-held-text)] bg-transparent"
      : "border-dashed border-[var(--color-border-strong)] text-[var(--color-text-muted)]";
  const inner = <><Wrench className="w-3.5 h-3.5 shrink-0" /><span className="truncate">{label}</span>{!asset && !ask && !eq && !none && scope.canEdit && <Plus className="w-3 h-3 shrink-0" />}</>;
  const cls = `inline-flex items-center gap-1.5 max-w-full ${compact ? "h-8 px-2.5 text-caption" : "h-8 px-3 text-caption"} rounded-lg border font-medium ${tone}`;
  return (
    <>
      {scope.canEdit
        ? <button type="button" onClick={() => setOpen(true)} className={`${cls} hover:bg-[var(--color-surface-2)]`} title="The equipment this is on">{inner}</button>
        : <span className={cls}>{inner}</span>}
      {open && <EquipmentPicker target={milestone} milestones={milestones} onClose={() => setOpen(false)} />}
    </>
  );
}

export function EquipmentPicker({ target, milestones, onClose }: { target: Milestone; milestones: Milestone[]; onClose: () => void }) {
  const scope = useEquipmentScope()!;
  const { hasAnyRole } = useRole();
  const { showToast } = useToast();
  const isAdmin = hasAnyRole(["Admin"]);
  const canSetUnit = scope.canManage || isAdmin;
  const { data, error, reload } = useEquipmentRegistry(scope.orgId, scope.projectId);
  const owner = useMemo(() => ownerOf(target, milestones), [target, milestones]);
  const byId = useMemo(() => new Map(milestones.filter((x) => x.id).map((x) => [x.id!, x])), [milestones]);
  // Equipment goes on the work order (the task); its steps take it from there.
  const isStep = owner.id !== target.id;
  const saveOn = owner;
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [unitQuery, setUnitQuery] = useState("");
  const [adding, setAdding] = useState<{ tag: string; unit: string; code: string; touched: boolean; what: string } | null>(null);
  const actor = { id: scope.userId, name: scope.userName };

  // Kept the same from one draw to the next, so the lists built from them
  // below are built once per change and not on every draw.
  const units: UnitChoice[] = useMemo(() => data?.projectUnits ?? [], [data]);
  const unitCodes = useMemo(() => units.map((u) => u.code), [units]);
  const unitLabel = (code: string | null | undefined) => unitName(units.find((u) => u.code === code) ?? data?.units.find((u) => u.code === code) ?? (code ? { code, label: `Unit ${code}` } : null));
  const registry: PickAsset[] = useMemo(() => data?.registry ?? [], [data]);
  const ask = requestOf(saveOn) ?? requestOf(owner);
  const current = equipmentOf(saveOn, byId);
  // What the work order's name says it's on (E-12 - Transmix Feed…).
  const guess = useMemo(() => ask?.tag ?? proposeTag(owner, byId), [ask, owner, byId]);
  const list = useMemo(() => unitEquipment(registry, unitCodes, query), [registry, unitCodes, query]);
  // The plant's number for the work order's own equipment, from the
  // schedule's Equipment column. The ID decides: the equipment with that ID
  // is the work order's, whatever name the list has it under.
  const fromSchedule = useMemo(() => scheduleId(saveOn, byId) ?? scheduleId(owner, byId), [saveOn, owner, byId]);
  const idHit = useMemo(() => (fromSchedule ? registry.find((a) => sameEquipmentId(a.code, fromSchedule)) : undefined), [fromSchedule, registry]);
  // By its name, in the project's units. Two pieces of one name in a unit
  // (two V-5s): the ID says which.
  const guessHit = guess
    ? (idHit && nameKey(idHit.tag) === nameKey(guess) ? idHit : registry.find((a) => a.unitCode != null && unitCodes.includes(a.unitCode) && nameKey(a.tag) === nameKey(guess)))
    : undefined;
  const idNameDiffers = !!idHit && !!guess && nameKey(idHit.tag) !== nameKey(guess);
  // Its name is one registered piece and its number another: a person picks.
  const twoAnswers = !!idHit && !!guessHit && idHit.id !== guessHit.id;
  const [drawnFor, setDrawnFor] = useState<{ id: string; rows: DrawnName[] } | null>(null);
  useEffect(() => {
    let live = true;
    if (!idNameDiffers || !fromSchedule) return;
    void drawnNamesForId(scope.orgId, fromSchedule).then((rows) => { if (live) setDrawnFor({ id: fromSchedule, rows }); }).catch(() => undefined);
    return () => { live = false; };
  }, [idNameDiffers, fromSchedule, scope.orgId]);
  // What the drawings print beside that number (read: the answer is in).
  const drawnRead = !!drawnFor && drawnFor.id === fromSchedule;
  const drawn = drawnRead ? drawnFor!.rows : [];
  const drawnBacks = !!guess && drawn.some((d) => nameKey(d.tag) === nameKey(guess));
  // The name to add or ask for: what's typed when it reads as a tag, else the guess.
  const typedTag = query.trim() && splitTag(query.trim()) ? query.trim().toUpperCase() : null;
  const want = typedTag ?? (guessHit || idHit ? null : guess);
  const wantHere = want ? registry.some((a) => a.unitCode != null && unitCodes.includes(a.unitCode) && nameKey(a.tag) === nameKey(want)) : false;
  const elsewhere = want ? sameNameElsewhere(want, registry, unitCodes) : [];

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setErr(null);
    try { await fn(); } catch (e) { setErr(sayError(e)); } finally { setBusy(null); }
  };
  const done = (words: string) => {
    window.dispatchEvent(new CustomEvent(EQUIPMENT_CHANGED));
    scope.onChanged?.();
    showToast({ type: "success", title: words });
    onClose();
  };
  const titleOf = (m: Milestone) => `${m.workOrderRef ? `WO ${m.workOrderRef} · ` : ""}${m.name}`;
  const link = (a: PickAsset) => run(a.id, async () => {
    // Found by its ID under another name: the work order keeps the name it uses.
    const equipment = { assetId: a.id, tag: idHit && a.id === idHit.id && idNameDiffers && !twoAnswers && guess ? guess : plainName(a.tag) };
    await setWorkOrderEquipment({ orgId: scope.orgId, projectId: scope.projectId, projectName: scope.projectName, ownerId: saveOn.id!, title: titleOf(saveOn), equipment, unit: a.unitCode ?? undefined, actor, existing: data?.edges });
    noteEquipmentSaved(scope.projectId, saveOn.id!, { equipment, unit: a.unitCode ?? undefined });
    done(`${titleOf(saveOn)} is on ${linkedLabel(a, equipment.tag)}`);
  });
  const setNone = () => run("none", async () => {
    await setWorkOrderEquipment({ orgId: scope.orgId, projectId: scope.projectId, projectName: scope.projectName, ownerId: saveOn.id!, title: titleOf(saveOn), equipment: null, actor, existing: data?.edges });
    noteEquipmentSaved(scope.projectId, saveOn.id!, { equipment: null });
    done(`${titleOf(saveOn)}: on no equipment`);
  });
  const pickUnit = (u: UnitChoice) => run(`unit:${u.code}`, async () => {
    await setProjectUnit({ orgId: scope.orgId, projectId: scope.projectId, projectName: scope.projectName, unit: u, before: data?.edges ?? [], actor });
    await reload();
    window.dispatchEvent(new CustomEvent(EQUIPMENT_CHANGED));
  });
  const askAdmin = (tag: string) => run("ask", async () => {
    await requestEquipment({ orgId: scope.orgId, projectId: scope.projectId, projectName: scope.projectName, ownerId: saveOn.id!, title: titleOf(saveOn), tag, unit: units[0] ?? null, actor });
    done(`Asked an admin to add ${tag}. When it's added, it links to this work order.`);
  });
  const withdraw = () => run("withdraw", async () => {
    await clearEquipmentRequest(saveOn.id!, scope.userId);
    if (saveOn.id !== owner.id) await clearEquipmentRequest(owner.id!, scope.userId);
    done(isAdmin ? "Turned down" : "Ask withdrawn");
  });
  const rename = () => run("rename", async () => {
    if (!idHit || !guess) return;
    await renameEquipment(idHit.id, guess, scope.userId ?? "");
    invalidateAssetCache();
    await reload();
    window.dispatchEvent(new CustomEvent(EQUIPMENT_CHANGED));
  });
  // A different name typed gets no number.
  const idFor = (tag: string) => (fromSchedule && guess && nameKey(tag) === nameKey(guess) ? fromSchedule : "");
  const startAdd = (tag: string) => {
    const code = idFor(tag);
    const byCode = code ? units.find((u) => code.startsWith(u.code))?.code : undefined;
    const unit = byCode ?? (ask?.unit && unitCodes.includes(ask.unit) ? ask.unit : units[0]?.code) ?? "";
    setAdding({ tag, unit, code, touched: false, what: descriptionFrom(owner.name, tag) });
  };

  const header = <ModalHeader icon={Wrench} title="Equipment" subtitle={titleOf(owner)} onClose={onClose} />;

  if (!data) {
    return (
      <Modal onClose={onClose} size="md">
        {header}
        <ModalBody><div className="flex items-center gap-2 text-body text-[var(--color-text-muted)]">{error ? <span className="text-[var(--state-overdue-text)]">{error}</span> : <><Loader2 className="w-4 h-4 animate-spin" /> Reading the equipment list…</>}</div></ModalBody>
      </Modal>
    );
  }

  // ── No unit on the project: set it first, then straight on. ──
  if (!units.length) {
    const shown = searchFilter(data.units, unitQuery, (u) => `${u.label} ${u.code}`);
    return (
      <Modal onClose={onClose} size="md">
        {header}
        <ModalBody className="space-y-3">
          <p className="text-body text-[var(--color-text)]"><b>This project isn&apos;t on a unit yet.</b> The equipment comes from the unit&apos;s list, so the unit comes first.</p>
          {!canSetUnit ? (
            <p className="text-body text-[var(--color-text-muted)]">The project owner, a co-owner or an admin sets it: in Setup › Unit &amp; equipment, or here.</p>
          ) : data.units.length === 0 ? (
            <p className="text-body text-[var(--color-text-muted)]">There are no units in the Site Codebook yet. An admin adds them under Admin › Codebook.</p>
          ) : (
            <>
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-text-faint)]" />
                <input autoFocus value={unitQuery} onChange={(e) => setUnitQuery(e.target.value)} placeholder="Which unit? (Transmix, 55…)" aria-label="Find the unit" className={`${field} pl-9`} />
              </div>
              <ul className="max-h-[50vh] overflow-y-auto border-y border-[var(--color-border)] divide-y divide-[var(--color-border)]">
                {shown.map((u) => (
                  <li key={u.code}>
                    <button type="button" disabled={!!busy} onClick={() => void pickUnit(u)} className="w-full flex items-center gap-2 px-3 min-h-11 text-left text-body hover:bg-[var(--color-surface-2)]">
                      <span className="font-display tabular-nums text-caption text-[var(--color-text-muted)] w-8 shrink-0">{u.code}</span>
                      <span className="flex-1 min-w-0 font-medium text-[var(--color-text)]">{u.label}</span>
                      {busy === `unit:${u.code}` && <Loader2 className="w-4 h-4 animate-spin" />}
                    </button>
                  </li>
                ))}
                {shown.length === 0 && <li className="px-3 py-3 text-body text-[var(--color-text-muted)]">No unit matches.</li>}
              </ul>
            </>
          )}
          {err && <p role="alert" className="text-caption text-[var(--state-overdue-text)] flex items-start gap-1.5"><CircleAlert aria-hidden className="w-3.5 h-3.5 shrink-0 mt-0.5" /><span>{err}</span></p>}
        </ModalBody>
      </Modal>
    );
  }

  // ── An admin adding equipment to the unit (and linking it). ──
  if (adding) {
    const check = checkNew({ tag: adding.tag, code: adding.code, unitCode: adding.unit }, registry);
    const suggested = idFor(adding.tag);
    const save = () => run("add", async () => {
      const a = await addToRegistry({ orgId: scope.orgId, tag: plainName(adding.tag).toUpperCase(), unitCode: adding.unit, createdBy: scope.userId ?? "", code: adding.code.trim(), description: adding.what });
      invalidateAssetCache();
      await reload();
      const equipment = { assetId: a.id, tag: plainName(a.tag) };
      await setWorkOrderEquipment({ orgId: scope.orgId, projectId: scope.projectId, projectName: scope.projectName, ownerId: saveOn.id!, title: titleOf(saveOn), equipment, unit: adding.unit, actor, existing: data.edges });
      if (saveOn.id !== owner.id && requestOf(owner)) await clearEquipmentRequest(owner.id!, scope.userId);
      noteEquipmentSaved(scope.projectId, saveOn.id!, { equipment, unit: adding.unit });
      done(`Added ${equipmentLabel(a)} to ${unitLabel(adding.unit)} and linked it`);
    });
    return (
      <Modal onClose={onClose} size="md">
        {header}
        <ModalBody className="space-y-3">
          <p className="text-body font-medium text-[var(--color-text)]">Add equipment to the unit</p>
          <label className="block"><span className={LBL}>Name</span>
            <input autoFocus value={adding.tag} onChange={(e) => { const tag = e.target.value; setAdding({ ...adding, tag, code: adding.touched ? adding.code : idFor(tag) }); }} className={`${field} mt-1 font-display tabular-nums`} placeholder="V-7" />
          </label>
          {units.length > 1 && (
            <label className="block"><span className={LBL}>Unit</span>
              <select value={adding.unit} onChange={(e) => setAdding({ ...adding, unit: e.target.value })} className={`${field} mt-1`}>
                {units.map((u) => <option key={u.code} value={u.code}>{unitName(u)}</option>)}
              </select>
            </label>
          )}
          <label className="block"><span className={LBL}>ID</span>
            <input value={adding.code} onChange={(e) => setAdding({ ...adding, code: e.target.value.toUpperCase(), touched: true })} className={`${field} mt-1 font-display tabular-nums`} placeholder={`${adding.unit}10.19`} />
            <span className="block mt-1 text-caption text-[var(--color-text-muted)]">
              {suggested ? (adding.code.trim() === suggested ? `From the schedule's Equipment column for ${owner.workOrderRef ? `WO ${owner.workOrderRef}` : "this work order"}.` : `The schedule's Equipment column says ${suggested}.`)
                : "Type its ID as the plant numbers it. It isn't worked out from the name: the number after the point isn't the tag's number."}
            </span>
          </label>
          <label className="block"><span className={LBL}>Description</span>
            <input value={adding.what} onChange={(e) => setAdding({ ...adding, what: e.target.value })} className={`${field} mt-1`} placeholder="Debutanizer Trim Cooler" />
          </label>
          {adding.tag.trim() && (
            <p className="text-caption text-[var(--color-text)]">Shows as <b>{equipmentLabel({ tag: adding.tag.trim().toUpperCase(), code: adding.code, description: adding.what })}</b></p>
          )}
          {units.length === 1 && <p className="text-caption text-[var(--color-text-muted)]">On {unitLabel(adding.unit)}.</p>}
          {check.kind === "same_name" && (
            <div className="border-l-2 border-[var(--state-held)] pl-3 py-1 text-caption text-[var(--state-held-text)] space-y-2">
              <p><b>{equipmentLabel(check.asset)} is already on {unitLabel(check.asset.unitCode)}</b>. If it&apos;s that one, link it. With a different ID it&apos;s a different piece: Add makes it its own.</p>
              <button type="button" disabled={!!busy} onClick={() => void link(check.asset)} className={quiet}><Check className="w-4 h-4" /> Link {plainName(check.asset.tag)}</button>
            </div>
          )}
          {check.kind === "same_id" && <p className="text-caption text-[var(--state-overdue-text)]"><AlertTriangle className="inline w-3.5 h-3.5 mr-1" />ID {adding.code.trim()} is already {equipmentLabel(check.asset)} on {unitLabel(check.asset.unitCode)}. Each ID is one piece of equipment.</p>}
          {check.kind === "bad_id" && adding.code.trim() !== "" && <p className="text-caption text-[var(--state-overdue-text)]">{check.words}</p>}
          {sameNameElsewhere(adding.tag, registry, [adding.unit]).length > 0 && check.kind !== "same_name" && (
            <p className="text-caption text-[var(--color-text-muted)]">{plainName(adding.tag)} is also on {sameNameElsewhere(adding.tag, registry, [adding.unit]).map((a) => `${unitLabel(a.unitCode)} as ${equipmentLabel(a)}`).join(", ")}: a different piece, with its own ID.</p>
          )}
          {err && <p role="alert" className="text-caption text-[var(--state-overdue-text)] flex items-start gap-1.5"><CircleAlert aria-hidden className="w-3.5 h-3.5 shrink-0 mt-0.5" /><span>{err}</span></p>}
        </ModalBody>
        <ModalFooter>
          <button type="button" onClick={() => setAdding(null)} className={quiet}>Back</button>
          <button type="button" disabled={!!busy || (check.kind !== "ok" && check.kind !== "same_name")} onClick={() => void save()} className={btn}>
            {busy === "add" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} {busy === "add" ? "Adding" : "Add and link"}
          </button>
        </ModalFooter>
      </Modal>
    );
  }

  // ── Pick from the unit's list. ──
  return (
    <Modal onClose={onClose} size="md">
      {header}
      <ModalBody className="space-y-3">
        {isStep && <p className="text-caption text-[var(--color-text-muted)]">For the whole work order: every step on it is on the same equipment.</p>}
        <p className="text-caption text-[var(--color-text-muted)]">
          From {units.map(unitName).join(" and ")}{current ? <> · now <b className="text-[var(--color-text)]">{(() => { const a = current.assetId ? registry.find((x) => x.id === current.assetId) : undefined; return a ? linkedLabel(a, current.tag) : `${current.tag}${current.assetId ? "" : " (not linked)"}`; })()}</b></> : null}
        </p>
        {ask && (
          <div className="border-l-2 border-[var(--state-held)] pl-3 py-1 text-caption text-[var(--state-held-text)] space-y-2">
            <p><b>{ask.tag}</b> asked for{ask.byName ? ` by ${ask.byName}` : ""}{ask.at ? ` on ${new Date(ask.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true })}` : ""}: not in the unit&apos;s list yet.</p>
            <div className="flex flex-wrap gap-2">
              {isAdmin && !registry.some((a) => a.unitCode != null && unitCodes.includes(a.unitCode) && nameKey(a.tag) === nameKey(ask.tag)) && <button type="button" onClick={() => startAdd(ask.tag)} className={btn}><Plus className="w-4 h-4" /> Add {ask.tag}</button>}
              <button type="button" disabled={!!busy} onClick={() => void withdraw()} className={quiet}><X className="w-4 h-4" /> {isAdmin ? "Turn down" : "Withdraw the ask"}</button>
            </div>
          </div>
        )}
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-text-faint)]" />
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="V-7, 5510.19 or a word" aria-label="Find equipment" className={`${field} pl-9`} />
        </div>
        {!query && idHit && (!guessHit || guessHit.id !== idHit.id) && (
          <div className="space-y-2" data-id-hit>
            <button type="button" disabled={!!busy} onClick={() => void link(idHit)} className={hit}>
              <span className="text-body font-medium text-[var(--color-text-muted)] shrink-0">From its ID</span>
              <AssetText a={idHit} />
              {busy === idHit.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4 text-[var(--color-text-muted)]" />}
            </button>
            {twoAnswers && guessHit && (
              <p className="border-l-2 border-[var(--state-held)] pl-3 py-1 text-caption text-[var(--state-held-text)]" data-two-answers>
                The work order&apos;s name says <b>{equipmentLabel(guessHit)}</b>. Its equipment number <b className="font-display tabular-nums">{fromSchedule}</b> is <b>{equipmentLabel(idHit)}</b>. One of the two is wrong on the work order: pick the one it is on.
              </p>
            )}
            {idNameDiffers && !twoAnswers && (
              <div className="border-l-2 border-[var(--state-held)] pl-3 py-1 space-y-1.5 text-caption text-[var(--state-held-text)]">
                <p>The work order&apos;s equipment number is <b className="font-display tabular-nums">{fromSchedule}</b>. The equipment list has that number as <b>{plainName(idHit.tag)}</b>; this work order calls it <b>{guess}</b>.</p>
                {drawn.length > 0 && (
                  <ul className="space-y-0.5">
                    {drawn.map((d) => <li key={`${d.documentId}|${d.tag}`} className="break-words"><b>{d.sheet}</b> prints <b>{d.tag}</b>{d.name ? ` ${d.name}` : ""}</li>)}
                  </ul>
                )}
                {/* A rename only on the drawings' word: some sheet prints this name beside this number. */}
                {drawnRead && !drawnBacks && <p>No drawing on file prints {guess} beside {fromSchedule}. Check the work order&apos;s name and its equipment number before changing the list.</p>}
                {drawnBacks && (isAdmin
                  ? <button type="button" disabled={!!busy} onClick={() => void rename()} className={quiet}>{busy === "rename" && <Loader2 className="w-4 h-4 animate-spin" />} Rename it {guess} in the equipment list</button>
                  : <p className="text-caption">An admin can rename it in the equipment list.</p>)}
              </div>
            )}
          </div>
        )}
        {!query && guessHit && (
          <button type="button" disabled={!!busy} onClick={() => void link(guessHit)} className={hit}>
            <span className="text-body font-medium text-[var(--color-text-muted)] shrink-0">From its name</span>
            <AssetText a={guessHit} />
            {busy === guessHit.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4 text-[var(--color-text-muted)]" />}
          </button>
        )}
        <ul className="max-h-[42vh] overflow-y-auto border-y border-[var(--color-border)] divide-y divide-[var(--color-border)]">
          {list.slice(0, 80).map((a) => {
            const on = current?.assetId === a.id;
            return (
              <li key={a.id}>
                <button type="button" disabled={!!busy} onClick={() => void link(a)} className={`w-full flex items-center gap-2 px-3 min-h-11 text-left hover:bg-[var(--color-surface-2)] ${on ? "bg-[var(--color-surface-2)]" : ""}`}>
                  <AssetText a={a} />
                  {units.length > 1 && <span className="text-caption text-[var(--color-text-muted)] shrink-0">{a.unitCode}</span>}
                  {busy === a.id ? <Loader2 className="w-4 h-4 animate-spin" /> : on ? <Check className="w-4 h-4 text-[var(--color-text-muted)]" /> : null}
                </button>
              </li>
            );
          })}
          {list.length === 0 && (
            <li className="px-3 py-3 text-body text-[var(--color-text-muted)]">
              {registry.some((a) => a.unitCode != null && unitCodes.includes(a.unitCode)) ? "Nothing on the unit matches." : `${units.map((u) => u.label).join(" and ")} ${units.length === 1 ? "has" : "have"} no equipment in the list yet.`}
            </li>
          )}
        </ul>
        {!want && (
          <p className="text-caption text-[var(--color-text-muted)]">Not listed? Type its name, like V-7, to {isAdmin ? "add it to the unit" : "ask an admin to add it"}.</p>
        )}
        {want && !wantHere && (
          <div className="border-t border-[var(--color-border)] pt-3 space-y-2">
            <p className="text-caption text-[var(--color-text)]"><b className="font-display tabular-nums">{want}</b> isn&apos;t in {units.length === 1 ? `${units[0].label}'s` : "the units'"} list.</p>
            {elsewhere.length > 0 && <p className="text-caption text-[var(--color-text-muted)]">{elsewhere.map((a) => `${equipmentLabel(a)} on ${unitLabel(a.unitCode)}`).join(", ")} {elsewhere.length === 1 ? "is a different piece" : "are different pieces"}: not this unit&apos;s.</p>}
            {isAdmin
              ? <button type="button" disabled={!!busy} onClick={() => startAdd(want)} className={btn}><Plus className="w-4 h-4" /> Add {want} to {units.length === 1 ? units[0].label : "the unit"}</button>
              : ask && nameKey(ask.tag) === nameKey(want)
                ? <p className="text-caption text-[var(--color-text-muted)]">Already asked for.</p>
                : <button type="button" disabled={!!busy} onClick={() => void askAdmin(want)} className={btn}>{busy === "ask" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Ask an admin to add {want}</button>}
            {!isAdmin && <p className="text-caption text-[var(--color-text-muted)]">Only admins add equipment to a unit, so nothing gets added twice or wrong.</p>}
          </div>
        )}
        {err && <p role="alert" className="text-caption text-[var(--state-overdue-text)] flex items-start gap-1.5"><CircleAlert aria-hidden className="w-3.5 h-3.5 shrink-0 mt-0.5" /><span>{err}</span></p>}
      </ModalBody>
      <ModalFooter>
        <button type="button" disabled={!!busy} onClick={() => void setNone()} className={quiet}><Ban className="w-4 h-4" /> On no equipment</button>
        <button type="button" onClick={onClose} className={quiet}>Close</button>
      </ModalFooter>
    </Modal>
  );
}
