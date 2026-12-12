"use client";

// The Documents home. One thing up top: the search (numbers, equipment
// tags, words inside a drawing), with your recent searches one tap away.
// Under it, what is yours to act on (what you have checked out, with the
// time left on each), the libraries as pictures you open, and the drawings
// you opened last. The map of the libraries and the site opens from its
// button; the library tools are in each library's ⋯ menu.

import React, { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { compareFolders } from "@/lib/folderOrder";
import { lastLoaded, keepLoaded } from "@/lib/warmLoads";
import { useRole } from "@/components/providers/RoleContext";
import type { AccessControl, LibraryConfig, Role } from "@/types/schema";
import { Settings, RefreshCw, Trash2, KeyRound, Palette, Map as MapIcon } from "lucide-react";
import { useFind } from "@/components/find/useFind";
import FindPanel, { findMapState } from "@/components/find/FindPanel";
import FindMap from "@/components/find/FindMap";
import { folderForUnit } from "@/lib/findEverywhere";
import { withParams } from "@/lib/docsPlace";
import ErrorNote from "@/components/ui/ErrorNote";
import { friendlyError } from "@/lib/friendlyError";
import { onTransitionClick } from "@/lib/viewTransition";
import CustomizeNodeModal, { type CustomizeValue } from "@/components/documents/CustomizeNodeModal";
import DocViewTabs from "@/components/documents/DocViewTabs";
import { PageShell } from "@/components/ui/PageShell";
import { PageHero, PageBody, Card, heroQuiet } from "@/components/ui/PageHero";
import { Modal, ModalHeader, ModalBody } from "@/components/ui/Modal";
import type { MoreItem } from "@/components/ui/MoreMenu";
import { appAlert, appConfirm } from "@/components/providers/DialogProvider";
import DocsSearch, { useRecentSearches } from "@/components/documents/home/DocsSearch";
import CheckedOutToYou from "@/components/documents/home/CheckedOutToYou";
import RecentDocs from "@/components/documents/home/RecentDocs";
import LibraryTiles, { LibraryTilesSkeleton, type LibraryLast, type TileLibrary } from "@/components/documents/home/LibraryTiles";
import { filesForVersions } from "@/components/documents/home/docsHomeData";

type UiLibrary = LibraryConfig & {
  _id: string;
  _canRead: boolean;
  _isPublicRead: boolean;
};

const isControllerRole = (role: Role) => role === "Admin" || role === "DocCtrl";
const toArrayRole = (v: unknown): Role[] => (Array.isArray(v) ? (v as Role[]) : []);
const safeLower = (v: unknown) => (typeof v === "string" ? v.toLowerCase() : "");

function computeCanRead(lib: Partial<LibraryConfig>, role: Role) {
  const readAccess = (lib as { readAccess?: Role[] | "ALL" }).readAccess;
  if (readAccess === "ALL") return true;

  const readList = toArrayRole(readAccess);
  const visibleTo = toArrayRole((lib as { visibleTo?: unknown }).visibleTo);

  return readList.includes(role) || visibleTo.includes(role);
}

function computeIsPublicRead(lib: Partial<LibraryConfig>) {
  return (lib as { readAccess?: Role[] | "ALL" }).readAccess === "ALL";
}

/** A plain left click (not a new tab or window). */
const plainClick = (e: React.MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

export default function DocumentsHomePage() {
  const router = useRouter();
  const { activeRole, userEmail, activeOrgId, uid } = useRole();
  // Opened again in this sign-in: the libraries and their facts as last
  // read, at once, while they are read afresh (lib/warmLoads). Kept per
  // workspace, account and role.
  const keep = (part: string) => `docs-home:${part}:${activeOrgId ?? ""}|${uid ?? ""}|${activeRole}`;
  const [kept] = useState(() => lastLoaded<UiLibrary[]>(keep("libs")));

  // Start false — only flip to true once we actually have everything we need
  // to fetch. This avoids "Loading libraries..." showing up forever when the
  // useEffect bails out before calling fetchLibraries.
  const [loading, setLoading] = useState(false);
  // "No libraries" is only true once a load has answered.
  const [loadedOnce, setLoadedOnce] = useState(!!kept);
  const [refreshing, setRefreshing] = useState(false);
  // Bumped by Refresh: the sections under the libraries read afresh too.
  const [refreshKey, setRefreshKey] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const [libraries, setLibraries] = useState<UiLibrary[]>(kept ?? []);
  // Documents per library (current ones — archived excluded), counted on the
  // server without fetching rows.
  const libIdsKey = libraries.map((l) => l._id).join(",");
  const keptFor = <T,>(part: string) => lastLoaded<T>(`${keep(part)}|${libIdsKey}`);
  const [libCounts, setLibCounts] = useState<Map<string, number>>(() => keptFor<Map<string, number>>("counts") ?? new Map());
  useEffect(() => {
    if (!activeOrgId || !libIdsKey) return;
    let alive = true;
    void Promise.all(libIdsKey.split(",").map(async (id) => {
      const { count } = await supabase.from("documents").select("id", { count: "exact", head: true })
        .eq("org_id", activeOrgId).eq("library_id", id).neq("status", "Archived");
      return [id, count ?? 0] as const;
    })).then((pairs) => {
      const m = new Map(pairs);
      keepLoaded(`${keep("counts")}|${libIdsKey}`, m);
      if (alive) setLibCounts(m);
    }).catch(() => undefined);
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `keep` is the workspace, account and role
  }, [activeOrgId, libIdsKey, refreshKey]);
  // What changed last in each library: the most recently updated document,
  // its number and rev, when, and its file (the library's picture when it
  // has no cover of its own).
  const [lastChange, setLastChange] = useState<Map<string, LibraryLast>>(() => keptFor<Map<string, LibraryLast>>("last") ?? new Map());
  useEffect(() => {
    if (!activeOrgId || !libIdsKey) return;
    let alive = true;
    type Row = { document_number?: string | null; title?: string | null; name?: string | null; rev?: string | null; updated_at?: string | null; current_version_id?: string | null };
    void Promise.all(libIdsKey.split(",").map(async (id) => {
      const { data } = await supabase.from("documents").select("document_number,title,name,rev,updated_at,current_version_id")
        .eq("org_id", activeOrgId).eq("library_id", id).neq("status", "Archived")
        .order("updated_at", { ascending: false }).limit(1);
      return [id, (data?.[0] ?? null) as Row | null] as const;
    })).then(async (pairs) => {
      const files = await filesForVersions(pairs.map(([, r]) => r?.current_version_id ?? "")).catch(() => new Map<string, { path: string | null; type: string | null }>());
      const m = new Map<string, LibraryLast>();
      for (const [id, r] of pairs) {
        if (!r?.updated_at) continue;
        const f = r.current_version_id ? files.get(r.current_version_id) : undefined;
        m.set(id, { number: r.document_number || r.title || r.name || "A document", rev: r.rev ?? null, at: r.updated_at, filePath: f?.path ?? null, fileType: f?.type ?? null });
      }
      keepLoaded(`${keep("last")}|${libIdsKey}`, m);
      if (!alive) return;
      setLastChange(m);
    }).catch(() => undefined);
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `keep` is the workspace, account and role
  }, [activeOrgId, libIdsKey, refreshKey]);
  // The map: each library and its top folders, named as in the libraries'
  // own lists. Hidden folders stay hidden from who can't see them.
  const [topFolders, setTopFolders] = useState<Map<string, Array<{ id: string; name: string }>>>(() => keptFor<Map<string, Array<{ id: string; name: string }>>>("folders") ?? new Map());
  const controllerHere = isControllerRole(activeRole);
  useEffect(() => {
    if (!activeOrgId || !libIdsKey) return;
    let alive = true;
    let q = supabase.from("collections").select("id,name,library_id,parent_id,deleted_at,visibility,sort_order")
      .eq("org_id", activeOrgId).is("parent_id", null);
    if (!controllerHere) q = q.eq("visibility", "normal");
    void q.then(({ data }) => {
      if (!data) return;
      const m = new Map<string, Array<{ id: string; name: string; sortOrder?: number | null }>>();
      for (const r of data as Array<{ id: string; name: string | null; library_id: string; deleted_at?: string | null; sort_order?: number | null }>) {
        if (r.deleted_at) continue;
        m.set(r.library_id, [...(m.get(r.library_id) ?? []), { id: r.id, name: r.name ?? "Folder", sortOrder: r.sort_order ?? null }]);
      }
      // The library's own order (lib/folderOrder): a place set by hand
      // first, then counting order (1, 2, 10), not letter order (1, 10, 2).
      for (const list of m.values()) list.sort(compareFolders);
      keepLoaded(`${keep("folders")}|${libIdsKey}`, m);
      if (!alive) return;
      setTopFolders(m);
    });
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `keep` is the workspace, account and role
  }, [activeOrgId, libIdsKey, controllerHere, refreshKey]);
  const mapLibraries = useMemo(
    () => libraries.map((l) => ({ id: l._id, name: l.name, folders: topFolders.get(l._id) ?? [] })),
    [libraries, topFolders],
  );
  // A /d/<number> short link that found no exact match lands here with ?q=
  // pre-filling the search, so the user sees the nearest hits immediately.
  const [search, setSearch] = useState(() =>
    typeof window === "undefined" ? "" : (new URLSearchParams(window.location.search).get("q") ?? ""));
  // The search is kept in the address as it is typed (the entry is
  // rewritten, never a step per letter): opening a result and coming back
  // lands on the same search, its results kept (components/find/useFind).
  useEffect(() => {
    const t = window.setTimeout(() => {
      const next = withParams(window.location.search, { q: search.trim() ? search : null });
      if (next !== window.location.search) window.history.replaceState(null, "", `${window.location.pathname}${next}`);
    }, 350);
    return () => window.clearTimeout(t);
  }, [search]);
  const [deletingLibId, setDeletingLibId] = useState<string | null>(null);
  // Track which library tile the user clicked so we can render a
  // pending state on it while the route transition + page mount work.
  // useTransition keeps the click handler from blocking the UI.
  const [pendingLibId, setPendingLibId] = useState<string | null>(null);
  const [customizeLib, setCustomizeLib] = useState<UiLibrary | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [, startTransition] = useTransition();
  const recentSearches = useRecentSearches(uid);

  const saveLibraryAppearance = async (libId: string, v: CustomizeValue) => {
    const existing = libraries.find((l) => l._id === libId)?.pageConfig ?? {};
    const height = v.headerHeight === "auto" ? undefined : v.headerHeight;
    const background = v.bgType && v.bgType !== "none"
      ? { type: v.bgType, tint: v.bgTint, imagePath: v.bgImagePath, opacity: v.bgOpacity }
      : { type: "none" as const };
    const pageConfig = { ...existing, header: { ...(existing.header ?? {}), height }, background };
    const { error } = await supabase.from("libraries").update({
      color: v.color ?? null,
      icon: v.icon ?? null,
      cover_image_url: v.coverImageUrl ?? null,
      cover_tint: v.coverTint ?? null,
      description: v.description ?? null,
      page_config: pageConfig,
      updated_at: new Date().toISOString(),
    }).eq("id", libId);
    // Thrown, so the customize window stays open and says it didn't save.
    if (error) throw new Error(error.message);
    setLibraries((arr) => arr.map((l) => l._id === libId
      ? { ...l, color: v.color, icon: v.icon, coverImageUrl: v.coverImageUrl, coverTint: v.coverTint, description: v.description ?? l.description, pageConfig }
      : l));
  };

  const isController = isControllerRole(activeRole);

  const fetchLibraries = async (opts?: { silent?: boolean }) => {
    if (!activeOrgId) {
      setLibraries([]);
      setLoading(false);
      return;
    }

    if (!opts?.silent) setLoading(true);
    setError(null);

    try {
      const { data, error: qErr } = await supabase
        .from("libraries")
        .select("*")
        .eq("org_id", activeOrgId)
        .order("created_at", { ascending: false });

      if (qErr) throw qErr;

      const libs = (data || []).map((row) => {
        const normalized: Partial<LibraryConfig> = {
          id: row.id,
          orgId: row.org_id ?? activeOrgId ?? "",
          name: row.name ?? "Untitled Library",
          description: row.description ?? "",
          type: row.type ?? "Engineering",
          customColumns: Array.isArray(row.custom_columns) ? row.custom_columns : [],
          writeAccess: toArrayRole(row.write_access),
          adminAccess: toArrayRole(row.admin_access),
          readAccess: row.read_access ?? "ALL",
          visibleTo: toArrayRole(row.visible_to),
          folderSecurity: row.folder_security ?? "Inherited",
          color: row.color ?? undefined,
          icon: row.icon ?? undefined,
          coverImageUrl: row.cover_image_url ?? undefined,
          coverTint: row.cover_tint ?? undefined,
          pageConfig: row.page_config ?? undefined,
          // Who may publish a new revision (Check in, from this page).
          acl: (row.acl as AccessControl | null) ?? undefined,
        };

        const _canRead = computeCanRead(normalized, activeRole);
        const _isPublicRead = computeIsPublicRead(normalized);

        return {
          ...(normalized as LibraryConfig),
          _id: row.id,
          _canRead,
          _isPublicRead,
        } as UiLibrary;
      });

      const visible = isController ? libs : libs.filter((l) => l._canRead);
      setLibraries(visible);
      keepLoaded(keep("libs"), visible);
    } catch (e: unknown) {
      console.error("DocumentsHomePage: failed to load libraries", e);
      setError("Couldn't load the libraries.");
      setLibraries([]);
    } finally {
      setLoadedOnce(true);
      if (!opts?.silent) setLoading(false);
    }
  };

  useEffect(() => {
    // Only fetch once we have both the user identity and a workspace.
    // Missing either is a benign empty state, not a loading state.
    if (!userEmail || !activeOrgId) return;
    // Opened again with the list on screen: read it afresh behind it.
    fetchLibraries(kept ? { silent: true } : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userEmail, activeRole, activeOrgId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return libraries;

    return libraries.filter((l) => {
      const hay = `${safeLower(l.name)} ${safeLower(l.description)} ${safeLower(l.type)}`;
      return hay.includes(q);
    });
  }, [libraries, search]);

  // The search box is the one search (equipment with its unit and ID,
  // drawings, words inside them); the map follows it when it is open.
  const finder = useFind(activeOrgId, search, null, { controller: isController });
  const searching = search.trim().length >= 2;
  const ms = findMapState(finder);
  const openUnitFolder = async (code: string) => {
    if (!activeOrgId) return;
    const f = await folderForUnit(activeOrgId, code, null);
    if (f) router.push(`/documents/${f.libraryId}?folderId=${f.chain[f.chain.length - 1].id}`);
  };

  // A search that found something is kept in the recent list once it has
  // sat for a moment (or at once on Enter, or when a result is opened).
  const { remember } = recentSearches;
  const found = finder.docOrder.length > 0 || (finder.quick?.equipment.length ?? 0) > 0 || finder.exact.length > 0;
  useEffect(() => {
    if (!searching || !found) return;
    const t = window.setTimeout(() => remember(search), 2500);
    return () => window.clearTimeout(t);
  }, [search, searching, found, remember]);

  const libAcl = useCallback((id: string) => libraries.find((l) => l._id === id)?.acl, [libraries]);

  if (!activeOrgId) {
    return (
      <PageShell width="full" className="max-w-[1500px]">
        <PageHero overlap={false} kicker="Document control" title="Pick a workspace."
          sub="Select a workspace from the sidebar to see its libraries. What you can open depends on your membership there." />
      </PageShell>
    );
  }

  const emptyState = (
    <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-5 py-6 flex flex-wrap items-center gap-x-4 gap-y-3">
      <p className="flex-1 min-w-[min(16rem,100%)] text-reading text-[var(--color-text)]">
        {isController ? "No libraries yet. Libraries hold your drawings, procedures and standards." : "No libraries you can open yet. Doc Control or an Admin can give you access."}
      </p>
      {isController && <Link href="/admin/libraries" className={heroQuiet}>Set up a library</Link>}
    </div>
  );

  const listLoading = loading || (!loadedOnce && !error && !!userEmail);

  const openLib = (id: string) => {
    setPendingLibId(id);
    startTransition(() => { router.push(`/documents/${id}`); });
  };

  const tiles = (list: UiLibrary[]): TileLibrary[] => list.map((l) => ({
    id: l._id, name: l.name, description: l.description, color: l.color, icon: l.icon,
    coverImageUrl: l.coverImageUrl, coverTint: l.coverTint,
    // A controller can open every library.
    canRead: l._canRead || isController, publicRead: l._isPublicRead,
  }));

  const deleteLibrary = async (lib: UiLibrary) => {
    if (!(await appConfirm({ title: `Delete the ${lib.name} library?`, message: "Its documents stay in the workspace but no longer belong to a library. The delete is recorded in the audit log and can't be undone.", confirmLabel: "Delete library", tone: "danger" }))) return;
    setDeletingLibId(lib._id);
    try {
      const { error } = await supabase.from("libraries").delete().eq("id", lib._id);
      if (error) { await appAlert({ message: `Couldn't delete ${lib.name}. ${friendlyError(error)}`, tone: "danger" }); return; }
      setLibraries((arr) => arr.filter((l) => l._id !== lib._id));
    } finally {
      setDeletingLibId(null);
    }
  };

  // Doc Control's tools for one library, in its ⋯ menu.
  const adminItems = isController ? (t: TileLibrary): MoreItem[] => {
    const lib = libraries.find((l) => l._id === t.id);
    if (!lib) return [];
    return [
      { icon: <Palette className="w-4 h-4" />, label: "Customize appearance", onClick: () => setCustomizeLib(lib) },
      { icon: <Settings className="w-4 h-4" />, label: "Name and columns", onClick: () => router.push(`/admin/libraries?lib=${lib._id}`) },
      { icon: <KeyRound className="w-4 h-4" />, label: "Who can open it", onClick: () => router.push(`/admin/permissions?lib=${lib._id}`) },
      { icon: <Trash2 className="w-4 h-4" />, label: "Delete library", tone: "bad", line: true, onClick: () => deleteLibrary(lib) },
    ];
  } : undefined;

  const libraryTiles = (list: UiLibrary[]) => (
    <LibraryTiles libs={tiles(list)} counts={libCounts} last={lastChange}
      pendingId={pendingLibId} deletingId={deletingLibId} adminItems={adminItems}
      onOpen={(lib, e) => {
        const plain = plainClick(e);
        onTransitionClick(e, () => openLib(lib.id));
        if (plain && !e.defaultPrevented) setPendingLibId(lib.id);
      }} />
  );

  const totalDocs = [...libCounts.values()].reduce((a, b) => a + b, 0);
  const countsIn = libraries.length > 0 && libraries.every((l) => libCounts.has(l._id));
  const docsWord = (n: number) => `${n.toLocaleString()} document${n === 1 ? "" : "s"}`;

  const mapButton = (
    <button type="button" onClick={() => setMapOpen(true)} className={heroQuiet}
      title="The libraries, their folders and the site's units on one map">
      <MapIcon aria-hidden className="w-4 h-4" />Map
    </button>
  );

  return (
    <PageShell width="full" className="max-w-[1500px]">
      <PageHero
        kicker="Document control"
        title="Documents"
        size="md"
        tools={<>
          <button
            onClick={async () => {
              setRefreshing(true);
              setRefreshKey((k) => k + 1);
              await fetchLibraries({ silent: true });
              setRefreshing(false);
            }}
            title="Refresh the libraries"
            aria-label="Refresh"
            className={heroQuiet}
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? "motion-safe:animate-spin" : ""}`} />
          </button>
          {/* Setting libraries up is Doc Control's, now and then: a quiet
              tool, not the page's main action. */}
          {isController && (
            <Link href="/admin/libraries" className={heroQuiet} aria-label="Library admin" title="Create libraries, set their columns and who can read them">
              <Settings className="h-4 w-4" /><span className="max-sm:hidden">Library admin</span>
            </Link>
          )}
        </>}
      >
        <DocViewTabs />
        <DocsSearch
          value={search}
          onChange={setSearch}
          onSubmit={(q) => remember(q)}
          placeholder={countsIn && totalDocs > 0 ? `Search ${docsWord(totalDocs)}` : "Search documents"}
          recent={recentSearches.items}
          onClearRecent={recentSearches.clear}
        />
      </PageHero>

      <PageBody>
        {searching ? (
          <>
            {filtered.length > 0 && (
              <section>
                <h2 className="flex items-baseline gap-2 font-display text-section leading-tight font-semibold text-[var(--color-heading)] mb-3">
                  Libraries <span className="font-sans text-body font-normal tabular-nums text-[var(--color-text-muted)]">{filtered.length} of {libraries.length}</span>
                  <button type="button" onClick={() => setSearch("")} className="ml-1 font-sans text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2 pointer-coarse:min-h-11">Clear</button>
                </h2>
                {libraryTiles(filtered)}
              </section>
            )}
            {/* Opening a result keeps the search in the recent list. */}
            <div onClickCapture={(e) => { if ((e.target as HTMLElement).closest("a,button")) remember(search); }}>
              <Card label={<>Search: “{search.trim()}”</>} action={mapButton}>
                <FindPanel orgId={activeOrgId} f={finder} unit={null} hideMap
                  onOpenFolder={(fo) => router.push(`/documents/${fo.libraryId}?folderId=${fo.id}`)}
                  onOpenHref={(href) => router.push(href)} />
              </Card>
            </div>
          </>
        ) : (
          <>
            {uid && (
              <CheckedOutToYou orgId={activeOrgId} uid={uid} userEmail={userEmail} role={activeRole}
                libraryAcl={libAcl} refreshKey={refreshKey} />
            )}

            <section aria-labelledby="docs-libs-h">
              <div className="flex items-center justify-between gap-3 mb-3 min-h-10">
                <h2 id="docs-libs-h" className="flex items-baseline gap-2 min-w-0 font-display text-section leading-tight font-semibold text-[var(--color-heading)]">
                  Libraries
                  {countsIn && totalDocs > 0 && <span className="font-sans text-body font-normal tabular-nums text-[var(--color-text-muted)] truncate">{docsWord(totalDocs)}</span>}
                </h2>
                {mapButton}
              </div>
              {listLoading ? <LibraryTilesSkeleton n={4} />
                : libraries.length === 0 ? (error
                  ? <ErrorNote error={error} title="The libraries didn't load." onRetry={() => void fetchLibraries()} />
                  : emptyState)
                : libraryTiles(libraries)}
            </section>

            {uid && <RecentDocs orgId={activeOrgId} uid={uid} userEmail={userEmail} role={activeRole} refreshKey={refreshKey} />}
          </>
        )}
      </PageBody>

      {/* The map of the libraries and the site, off the front of the page:
          it follows the search when there is one. */}
      {mapOpen && (
        <Modal onClose={() => setMapOpen(false)} size="2xl" label="Map">
          <ModalHeader title="Map" subtitle="Tap a library or a folder to open it. Whole site shows the units and their equipment." onClose={() => setMapOpen(false)} />
          <ModalBody className="!p-0">
            <FindMap orgId={activeOrgId} unit={searching ? ms.unit : null}
              libraries={mapLibraries}
              onPlace={(lib, folder) => { setMapOpen(false); router.push(folder ? `/documents/${lib}?folderId=${folder}` : `/documents/${lib}`); }}
              assetId={searching ? ms.assetId : null} docs={searching ? ms.docs : null} candidates={searching ? ms.candidates : undefined}
              onPickAsset={(id, tag) => {
                if (searching && finder.quick?.equipment.some((e) => e.id === id)) finder.pick(id);
                else { setSearch(tag); finder.pickWhenFound(id); }
              }}
              onUnit={(code) => { setMapOpen(false); void openUnitFolder(code); }}
              className="h-[min(70vh,640px)]" />
          </ModalBody>
        </Modal>
      )}

      {customizeLib && (
        <CustomizeNodeModal
          key={customizeLib._id}
          open={!!customizeLib}
          title={`Customize “${customizeLib.name}”`}
          storagePrefix={activeOrgId ? `orgs/${activeOrgId}/branding` : undefined}
          initial={{
            description: customizeLib.description,
            color: customizeLib.color,
            icon: customizeLib.icon,
            coverImageUrl: customizeLib.coverImageUrl,
            coverTint: customizeLib.coverTint,
            headerHeight: customizeLib.pageConfig?.header?.height ?? "auto",
            bgType: customizeLib.pageConfig?.background?.type ?? "none",
            bgTint: customizeLib.pageConfig?.background?.tint ?? "neutral",
            bgImagePath: customizeLib.pageConfig?.background?.imagePath,
            bgOpacity: customizeLib.pageConfig?.background?.opacity ?? 0.18,
          }}
          onClose={() => setCustomizeLib(null)}
          onSave={(v) => saveLibraryAppearance(customizeLib._id!, v)}
        />
      )}
    </PageShell>
  );
}
