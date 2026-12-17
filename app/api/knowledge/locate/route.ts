// /api/knowledge/locate — where a tag sits on a drawing sheet.
//
//   POST { orgId, documentId, page, tags[] }
//        → [{ tag, nx, ny, source: "text" | "vision" }]
//
// Two sources, one answer shape:
//   text-layer sheets  — already stored at ingest from the PDF's own
//                        coordinates. Free, exact, instant.
//   vision-read sheets — the model looks at the rendered page and points.
//                        Costs one cheap call for the WHOLE page (every
//                        requested tag at once), then caches forever, so
//                        the second person to ask pays nothing.
//
// ACL: the same fail-closed check as every other knowledge read — a mirror
// of a controlled document the caller can't read never resolves here either.

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { openAiKey } from "@/lib/ai/keyVault";
import { loadPrincipal, readableControlledDocIds } from "@/lib/knowledgeAccess";
import { normalizeTag } from "@/lib/codebook";
import { callAiModel, type AiProviderId } from "@/lib/ai/providerCall";
import { ALLOWED_PROVIDERS } from "@/lib/ai/pricing";
import { getMonthUsage, getCapUsd, recordAskUsage } from "@/lib/ai/usageServer";
import { jobModel } from "@/lib/ai/jobModelsServer";
import { LOCATE_SYSTEM, buildLocateUser, parseLocateResponse } from "@/lib/drawingLocate";
import { ensurePdfPolyfills } from "@/lib/knowledgeText";
import { r2, R2_BUCKET } from "@/lib/r2";
import { GetObjectCommand } from "@aws-sdk/client-s3";

export const runtime = "nodejs";
export const maxDuration = 60;

/** One page render + one model call has to fit comfortably. */
const LOCATE_BUDGET_MS = 40_000;
/** Asking for the world would turn one call into a bad transcription job. */
const MAX_TAGS = 12;

function bad(msg: string, status = 400) {
  return NextResponse.json({ error: msg }, { status });
}

/** The ways the index may hold a typed tag: as typed, with its dash (how
 *  tags read off a sheet are stored: "V4" is "V-4"), and with the number's
 *  leading zeros off ("V-04" is "V-4") or on, the way a sheet may print
 *  them ("V-4" is "V-04" and "V-004"). */
function spellings(typed: string): string[] {
  const dashed = normalizeTag(typed);
  const bare = dashed.replace(/^([A-Z]+-)0+(?=\d)/, "$1");
  const m = /^([A-Z]+-)(\d+)(.*)$/.exec(bare);
  const padded = m ? [2, 3, 4].filter((n) => n > m[2].length).map((n) => `${m[1]}${m[2].padStart(n, "0")}${m[3]}`) : [];
  return [...new Set([typed, dashed, bare, ...padded])];
}

export async function POST(req: NextRequest) {
  const startedAt = Date.now();
  const authHeader = req.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return bad("Unauthorized", 401);
  const { data: { user }, error: authErr } = await supabaseAdmin.auth.getUser(authHeader.slice(7));
  if (authErr || !user) return bad("Unauthorized", 401);

  let body: { orgId?: string; documentId?: string; page?: number; tags?: string[] };
  try { body = await req.json(); } catch { return bad("Expected JSON body"); }
  const orgId = String(body.orgId ?? "").trim();
  const documentId = String(body.documentId ?? "").trim();
  const page = Number(body.page ?? 0);
  const typed = [...new Set((body.tags ?? []).map((t) => String(t).trim().toUpperCase()).filter(Boolean))]
    .slice(0, MAX_TAGS);
  if (!orgId || !documentId || !page || typed.length === 0) {
    return bad("orgId, documentId, page and tags are required");
  }

  const principal = await loadPrincipal(orgId, user.id);
  if (!principal) return bad("Not a member of this workspace", 403);

  const { data: doc } = await supabaseAdmin
    .from("knowledge_documents")
    .select("id, org_id, library_id, name, file_key, source_document_id, vision_pages")
    .eq("id", documentId).eq("org_id", orgId).maybeSingle();
  if (!doc) return bad("Sheet not found", 404);

  // Fail closed: a mirrored controlled document obeys the source's ACL.
  if (doc.source_document_id) {
    try {
      const readable = await readableControlledDocIds(principal, [doc.source_document_id as string]);
      if (!readable.has(doc.source_document_id as string)) return bad("Not permitted", 403);
    } catch {
      return bad("Not permitted", 403);
    }
  }

  // ── Cached positions ───────────────────────────────────────────────────
  const { data: rows, error: entErr } = await supabaseAdmin
    .from("knowledge_page_entities")
    .select("tag, nx, ny, pos_source")
    .eq("document_id", documentId).eq("page", page).in("tag", [...new Set(typed.flatMap(spellings))]);
  if (entErr) {
    const missing = entErr.code === "42P01" || /does not exist|nx/i.test(entErr.message);
    return bad(
      missing
        ? "Locating tags on drawings needs migration 20260924 - run it in Supabase, then try again."
        : entErr.message,
      missing ? 424 : 500,
    );
  }

  const found = new Map<string, { tag: string; nx: number; ny: number; source: string }>();
  for (const r of (rows ?? []) as Array<{ tag: string; nx: number | null; ny: number | null; pos_source: string | null }>) {
    if (r.nx === null || r.ny === null || found.has(r.tag)) continue;
    found.set(r.tag, { tag: r.tag, nx: r.nx, ny: r.ny, source: r.pos_source ?? "text" });
  }
  // Only tags this page actually carries are worth a model call — asking it
  // to find something that isn't there is how you get a confident wrong dot.
  const onThisPage = new Set(((rows ?? []) as Array<{ tag: string }>).map((r) => r.tag));
  // From here on a tag goes by the spelling this page carries ("V4" typed
  // is the page's "V-4"); one the page doesn't carry goes by the index's
  // spelling, so the other sheets can be asked for it.
  const tags = [...new Set(typed.map((t) => spellings(t).find((s) => onThisPage.has(s)) ?? normalizeTag(t)))];
  const unlocated = tags.filter((t) => !found.has(t));
  const toLocate = unlocated.filter((t) => onThisPage.has(t));

  // ── Not here? Say WHERE. ───────────────────────────────────────────────
  // "V-3 isn't on this page" leaves an engineer exactly where they started;
  // "V-3 is on 025-PID-0103" is navigation. The entity index knows every
  // tag on every sheet in the library — use it. ACL fails closed: a mirror
  // of a controlled doc the caller can't read is never suggested.
  const missingHere = tags.filter((t) => !onThisPage.has(t));
  const elsewhere: Array<{
    tag: string; documentId: string; documentName: string; fileKey: string;
    page: number; sameDocument: boolean;
  }> = [];
  if (missingHere.length > 0) {
    try {
      // Another sheet may spell it its own way ("V-04"): each spelling asks
      // for the tag it stands for.
      const asked = new Map<string, string>();
      for (const t of missingHere) for (const s of spellings(t)) if (!asked.has(s)) asked.set(s, t);
      const { data: elseRows } = await supabaseAdmin
        .from("knowledge_page_entities")
        .select("document_id, page, tag")
        .eq("library_id", doc.library_id as string)
        .in("tag", [...asked.keys()])
        .limit(1000);
      const hits = (elseRows ?? []) as Array<{ document_id: string; page: number; tag: string }>;
      const hitDocIds = [...new Set(hits.map((r) => r.document_id))];
      if (hitDocIds.length > 0) {
        const { data: docRows } = await supabaseAdmin
          .from("knowledge_documents")
          .select("id, name, file_key, source_document_id")
          .in("id", hitDocIds);
        const docsById = new Map((docRows ?? []).map((d) => [d.id as string, d]));
        const mirrors = (docRows ?? []).filter((d) => d.source_document_id);
        let readable = new Set<string>();
        if (mirrors.length > 0) {
          try {
            readable = await readableControlledDocIds(
              principal, [...new Set(mirrors.map((d) => d.source_document_id as string))]);
          } catch { readable = new Set(); }
        }
        const best = new Map<string, { document_id: string; page: number }>();
        // Prefer another page of the OPEN sheet, then the lowest page.
        const score = (h: { document_id: string; page: number }) =>
          (h.document_id === documentId ? 0 : 1_000_000) + h.page;
        for (const h of hits) {
          const d = docsById.get(h.document_id);
          if (!d) continue;
          if (d.source_document_id && !readable.has(d.source_document_id as string)) continue;
          const tag = asked.get(h.tag) ?? h.tag;
          const prev = best.get(tag);
          if (!prev || score(h) < score(prev)) best.set(tag, h);
        }
        for (const [tag, hit] of best) {
          const d = docsById.get(hit.document_id)!;
          elsewhere.push({
            tag, documentId: hit.document_id,
            documentName: d.name as string, fileKey: d.file_key as string,
            page: hit.page, sameDocument: hit.document_id === documentId,
          });
        }
      }
    } catch { /* best-effort — a missing answer here just means less help */ }
  }
  const trulyAbsent = missingHere.filter((t) => !elsewhere.some((e) => e.tag === t));

  if (toLocate.length === 0) {
    return NextResponse.json({
      positions: [...found.values()],
      notOnPage: trulyAbsent,
      elsewhere,
    });
  }

  // ── Vision locate ──────────────────────────────────────────────────────
  const { data: conn } = await supabaseAdmin
    .from("ai_connections").select("provider, model, api_key")
    .eq("org_id", orgId).eq("user_id", user.id).maybeSingle();
  if (!conn || !ALLOWED_PROVIDERS.includes(conn.provider as AiProviderId)) {
    return NextResponse.json({
      positions: [...found.values()],
      notOnPage: trulyAbsent,
      elsewhere,
      skipped: "These tags came from an AI-read sheet, so pointing at them needs your own AI key " +
        "(add one in AI settings). The sheet still opens at the right page.",
    });
  }
  const provider = conn.provider as AiProviderId;
  const [spent, cap] = await Promise.all([getMonthUsage(orgId, user.id), getCapUsd(orgId, user.id)]);
  if (cap > 0 && spent.spentUsd >= cap) {
    return NextResponse.json({
      positions: [...found.values()],
      notOnPage: trulyAbsent,
      elsewhere,
      skipped: `Monthly AI budget reached ($${spent.spentUsd.toFixed(2)} of $${cap.toFixed(2)}) - ` +
        "the sheet still opens at the right page.",
    });
  }

  // AI settings → Reading drawings & scans (default: the cheap reading tier).
  const readModel = await jobModel(orgId, user.id, { provider, model: conn.model as string }, "reading");
  try {
    ensurePdfPolyfills();
    const obj = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: doc.file_key as string }));
    const bytes = new Uint8Array(await new Response(obj.Body as ReadableStream).arrayBuffer());
    const { getDocumentProxy, renderPageAsImage } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes);
    const img = await renderPageAsImage(pdf, page, {
      width: 1800,
      canvasImport: () => import("@napi-rs/canvas"),
    });
    const out = await callAiModel({
      provider,
      model: readModel,
      apiKey: openAiKey(conn.api_key as string),
      system: LOCATE_SYSTEM,
      user: buildLocateUser(toLocate, doc.name as string, page),
      maxTokens: 500,
      images: [{ base64: Buffer.from(img as ArrayBuffer).toString("base64"), mediaType: "image/png" }],
      timeoutMs: Math.max(5_000, startedAt + LOCATE_BUDGET_MS - Date.now()),
    });
    await recordAskUsage({
      orgId, userId: user.id, provider,
      model: readModel,
      usage: out.usage, ok: true, op: "drawingLocate",
    });

    const located = parseLocateResponse(out.text, toLocate);

    // ── Passes 2-3: refine, zooming in each time. One glance at a whole
    //    E-size sheet gets the model to the right NEIGHBORHOOD; precision
    //    comes from cropping that neighborhood and asking again at full
    //    legibility, then repeating on the tighter answer. Global position =
    //    crop offset + fraction-within-crop, composed across passes.
    //
    //    One pass at 1/3 of the sheet still leaves a marker that reads as
    //    "somewhere around here" — on a 34-inch sheet a third is a foot of
    //    paper. The second pass at 1/9 gets it onto the label itself, which
    //    is the difference between a vague circle and a highlighter swipe.
    //    Bounded per request; a refine that fails keeps the coarser point,
    //    so this is never worse than the pass before it.
    const REFINE_MAX = 4;
    const CROP_DIVISORS = [3, 9];
    try {
      const { createCanvas, loadImage } = await import("@napi-rs/canvas");
      const base = await loadImage(Buffer.from(img as ArrayBuffer));
      for (const pos of located.slice(0, REFINE_MAX)) {
        for (const divisor of CROP_DIVISORS) {
          // Each pass needs room to render, call, and still return in time.
          if (Date.now() - startedAt > LOCATE_BUDGET_MS - 8_000) break;
          const cw = Math.max(200, Math.round(base.width / divisor));
          const ch = Math.max(200, Math.round(base.height / divisor));
          const cx = Math.min(Math.max(Math.round(pos.nx * base.width - cw / 2), 0), base.width - cw);
          const cy = Math.min(Math.max(Math.round(pos.ny * base.height - ch / 2), 0), base.height - ch);
          const outW = 1400;
          const outH = Math.round(ch * (outW / cw));
          const canvas = createCanvas(outW, outH);
          canvas.getContext("2d").drawImage(base, cx, cy, cw, ch, 0, 0, outW, outH);
          const cropB64 = canvas.toBuffer("image/png").toString("base64");
          try {
            const fine = await callAiModel({
              provider,
              model: readModel,
              apiKey: openAiKey(conn.api_key as string),
              system: LOCATE_SYSTEM,
              user:
                `This is a CROPPED CLOSE-UP of one region of "${doc.name}", page ${page}. ` +
                `Locate exactly one tag: ${pos.tag}`,
              maxTokens: 200,
              images: [{ base64: cropB64, mediaType: "image/png" }],
              timeoutMs: Math.max(5_000, startedAt + LOCATE_BUDGET_MS - Date.now()),
            });
            out.usage.inputTokens += fine.usage.inputTokens;
            out.usage.outputTokens += fine.usage.outputTokens;
            const fp = parseLocateResponse(fine.text, [pos.tag])[0];
            // No sighting in the close-up means the coarse point was off and
            // the tag isn't in this crop — zooming further would only chase
            // the error, so stop refining this tag and keep what we had.
            if (!fp) break;
            pos.nx = (cx + fp.nx * cw) / base.width;
            pos.ny = (cy + fp.ny * ch) / base.height;
          } catch { break; /* keep the coarser point */ }
        }
      }
    } catch { /* canvas unavailable — coarse points still ship */ }

    // Cache: the next person to ask this question pays nothing.
    for (const pos of located) {
      await supabaseAdmin.from("knowledge_page_entities")
        .update({ nx: pos.nx, ny: pos.ny, pos_source: "vision" })
        .eq("document_id", documentId).eq("page", page).eq("tag", pos.tag)
        .then(() => undefined, () => undefined);
      found.set(pos.tag, { ...pos, source: "vision" });
    }
    return NextResponse.json({
      positions: [...found.values()],
      notOnPage: trulyAbsent,
      elsewhere,
      // Named honestly: "the model looked and couldn't see it" is different
      // from "we never looked".
      notVisible: toLocate.filter((t) => !found.has(t)),
    });
  } catch (e) {
    // Locating is an enhancement — never let it break opening the sheet.
    return NextResponse.json({
      positions: [...found.values()],
      notOnPage: trulyAbsent,
      elsewhere,
      skipped: `Couldn't point at those tags: ${(e as Error).message}`,
    });
  }
}
