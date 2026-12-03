"use client";

// Template editor — register a blank template, attach examples, and approve
// the fill points the system detected.
//
// The one-time prep this feature needs: a blank Word file doesn't inherently
// say "the scope narrative goes here". So the template carries {tags} typed
// once, and this dialog READS the uploaded file, shows what it found, and
// proposes what each tag is for — the author approves rather than authors.

import React, { useState } from "react";
import {
  X, Loader2, FileText, Save, Sparkles, Database, Type, AlertTriangle, Trash2,
} from "lucide-react";
import { useToast } from "@/components/providers/ToastProvider";
import { friendlyError } from "@/lib/friendlyError";
import FileThumb from "@/components/ui/FileThumb";
import DropZone from "@/components/ui/DropZone";
import { useDraft } from "@/hooks/useDraft";
import { tryUpload } from "@/lib/uploadRetry";
import { Button } from "@/components/ui/Button";
import { Input, Textarea, Select } from "@/components/ui/Field";
import {
  uploadTemplateFile, analyzeTemplateFile, saveOutputTemplate,
  type OutputTemplate, type Placeholder,
} from "@/lib/outputTemplates";

const KIND_LABEL: Record<string, string> = { docx: "Word (.docx)", xlsx: "Excel (.xlsx)" };

// The words read from each example, kept with it, so taking an example off
// takes its words too. Saved as one text, the examples' words in order.
const SEP = "\n\n---\n\n";
/** A saved template's words, tied back to its Word examples when they line
 *  up one to one; otherwise kept as they are (read again on removal). */
function splitExampleWords(text: string, files: Array<{ key: string; name: string }>) {
  const docx = files.filter((f) => /\.docx$/i.test(f.name));
  const parts = text ? text.split(SEP) : [];
  if (parts.length > 0 && parts.length === docx.length) {
    return { words: Object.fromEntries(docx.map((f, i) => [f.key, parts[i]])) as Record<string, string>, other: "" };
  }
  return { words: {} as Record<string, string>, other: text };
}

export default function TemplateEditor({ orgId, template, onClose, onSaved }: {
  orgId: string;
  template: OutputTemplate | null;          // null = new
  onClose: () => void;
  onSaved: () => void;
}) {
  const { showToast } = useToast();
  const [name, setName] = useState(template?.name ?? "");
  const [description, setDescription] = useState(template?.description ?? "");
  const [kind, setKind] = useState<"docx" | "xlsx">(template?.kind ?? "docx");
  const [mode, setMode] = useState<OutputTemplate["mode"]>(template?.mode ?? "per_row");
  const [instructions, setInstructions] = useState(template?.instructions ?? "");
  const [filenamePattern, setFilenamePattern] = useState(template?.filenamePattern ?? "");
  const [templateFile, setTemplateFile] = useState<{ key: string; name: string } | null>(
    template?.templateFileKey ? { key: template.templateFileKey, name: template.templateFileName ?? "template" } : null,
  );
  const [examples, setExamples] = useState<Array<{ key: string; name: string }>>(template?.exampleFiles ?? []);
  const [seed] = useState(() => splitExampleWords(template?.exampleText ?? "", template?.exampleFiles ?? []));
  const [exampleWords, setExampleWords] = useState<Record<string, string>>(seed.words);
  // Words not tied to any example (an older template's), kept as they are.
  const [otherText, setOtherText] = useState(seed.other);
  const exampleText = [otherText, ...examples.map((ex) => exampleWords[ex.key] ?? "")].filter((t) => t.trim()).join(SEP);
  const [placeholders, setPlaceholders] = useState<Placeholder[]>(template?.placeholders ?? []);
  const [loops, setLoops] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  // Files picked in this sitting, by stored key, so each shows its thumb and size.
  const [pickedFiles, setPickedFiles] = useState<Record<string, File>>({});
  const [uploadError, setUploadError] = useState<{ which: "template" | "example"; file: File; msg: string } | null>(null);
  // A new template's typed fields wait on this device until it's saved.
  const typed = React.useMemo(() => ({ name, description, instructions, filenamePattern }), [name, description, instructions, filenamePattern]);
  const typedDraft = useDraft<typeof typed>(template ? null : `output-template:new:${orgId}`, typed,
    (d) => { setName(d.name ?? ""); setDescription(d.description ?? ""); setInstructions(d.instructions ?? ""); setFilenamePattern(d.filenamePattern ?? ""); },
    (d) => !Object.values(d).some((v) => (v ?? "").trim()));
  const [analysisNote, setAnalysisNote] = useState<string | null>(null);

  const onTemplatePicked = async (file: File | null) => {
    if (!file) return;
    const isXlsx = /\.xlsx?$/i.test(file.name);
    setBusy("template");
    setUploadError(null);
    // The transfer alone is retried from the corner card; reading the file
    // runs once it's up.
    const afterUp = async (up: { key: string; name: string }) => {
      setPickedFiles((m) => ({ ...m, [up.key]: file }));
      setTemplateFile(up);
      const nextKind = isXlsx ? "xlsx" : "docx";
      setKind(nextKind);
      const analysis = await analyzeTemplateFile(orgId, up.key, nextKind);
      setLoops(analysis.loops);
      if (analysis.placeholders.length > 0) {
        // Keep any settings already tuned for tags that still exist.
        const prior = new Map(placeholders.map((p) => [p.tag, p]));
        setPlaceholders(analysis.placeholders.map((p) => prior.get(p.tag) ?? p));
        setAnalysisNote(
          `Found ${analysis.placeholders.length} fill point${analysis.placeholders.length === 1 ? "" : "s"}` +
          (analysis.loops.length ? ` and ${analysis.loops.length} repeating block(s)` : "") +
          " - check what each one should be filled with below.",
        );
      } else {
        setAnalysisNote(
          "No {placeholders} found in that file. Add tags where content belongs - type " +
          "{project_name}, {scope_description} etc. into the template in Word, re-upload, and " +
          "they'll appear here. (Repeating tables use {#rows}…{/rows}.)",
        );
      }
      if (!name.trim()) setName(file.name.replace(/\.[^.]+$/, ""));
    };
    let up: { key: string; name: string };
    try {
      up = await tryUpload(file.name, () => uploadTemplateFile(orgId, file, "templates"), {
        onRetried: (u) => { setUploadError(null); void afterUp(u).catch((e: unknown) => showToast({ type: "error", title: "Couldn't read the template", message: friendlyError(e) })); },
      });
    } catch (e) {
      setUploadError({ which: "template", file, msg: (e as Error).message });
      setBusy(null);
      return;
    }
    try { await afterUp(up); }
    catch (e) { showToast({ type: "error", title: "Couldn't read the template", message: friendlyError(e) }); }
    finally { setBusy(null); }
  };

  const onExamplePicked = async (file: File | null) => {
    if (!file) return;
    setBusy("example");
    setUploadError(null);
    const afterUp = async (up: { key: string; name: string }) => {
      setPickedFiles((m) => ({ ...m, [up.key]: file }));
      setExamples((prev) => [...prev, up]);
      // Read the example's text so the model can copy its voice. Word only:
      // an .xlsx example is stored but not distilled.
      if (/\.docx$/i.test(file.name)) {
        const analysis = await analyzeTemplateFile(orgId, up.key, "docx");
        setExampleWords((m) => ({ ...m, [up.key]: analysis.preview }));
        const words = analysis.preview.trim() ? analysis.preview.trim().split(/\s+/).length : 0;
        showToast({ type: "success", title: `${file.name} attached as a style example. Read ${words.toLocaleString()} words.` });
      } else {
        showToast({ type: "success", title: `${file.name} attached as a style example.` });
      }
    };
    let up: { key: string; name: string };
    try {
      up = await tryUpload(file.name, () => uploadTemplateFile(orgId, file, "examples"), {
        onRetried: (u) => { setUploadError(null); void afterUp(u).catch((e: unknown) => showToast({ type: "error", title: "Couldn't read the example", message: friendlyError(e) })); },
      });
    } catch (e) {
      setUploadError({ which: "example", file, msg: (e as Error).message });
      setBusy(null);
      return;
    }
    try { await afterUp(up); }
    catch (e) { showToast({ type: "error", title: "Couldn't read the example", message: friendlyError(e) }); }
    finally { setBusy(null); }
  };

  // An example taken off takes its words. An older one whose words aren't
  // tied to it yet is read again, and its words come out of the text.
  const removeExample = async (ex: { key: string; name: string }) => {
    setExamples((prev) => prev.filter((p) => p.key !== ex.key));
    if (ex.key in exampleWords) {
      setExampleWords((m) => { const next = { ...m }; delete next[ex.key]; return next; });
      return;
    }
    if (!otherText.trim() || !/\.docx$/i.test(ex.name)) return;
    setBusy("unread");
    try {
      const { preview } = await analyzeTemplateFile(orgId, ex.key, "docx");
      setOtherText((t) => t.split(SEP).filter((part) => part !== preview).join(SEP));
    } catch (e) {
      showToast({ type: "error", title: `Couldn't take out the words from ${ex.name}`, message: friendlyError(e) });
    } finally { setBusy(null); }
  };

  // The blank template taken back out: the zone is back to choose another.
  // Its fill points stay, so their settings carry to the next file.
  const clearTemplateFile = () => { setTemplateFile(null); setAnalysisNote(null); setLoops([]); };

  // Escape closes, as the X does (not while a file is going up).
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && busy === null) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const updatePlaceholder = (tag: string, patch: Partial<Placeholder>) => {
    setPlaceholders((prev) => prev.map((p) => (p.tag === tag ? { ...p, ...patch } : p)));
  };

  const save = async () => {
    if (!name.trim()) { showToast({ type: "error", title: "Give the template a name." }); return; }
    if (!templateFile) { showToast({ type: "error", title: "Upload the blank template file." }); return; }
    setBusy("save");
    try {
      await saveOutputTemplate({
        orgId, id: template?.id, name: name.trim(), description: description.trim(),
        kind, templateFileKey: templateFile.key, templateFileName: templateFile.name,
        exampleFiles: examples, exampleText: exampleText.slice(0, 20000),
        placeholders, instructions: instructions.trim(), mode,
        filenamePattern: filenamePattern.trim(),
        columnMap: template?.columnMap ?? {},
      });
      typedDraft.clear();
      showToast({ type: "success", title: "Template saved." });
      onSaved();
      onClose();
    } catch (e) {
      showToast({ type: "error", title: "That didn't work", message: friendlyError(e) });
    } finally { setBusy(null); }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={template ? "Edit template" : "New output template"} className="fixed inset-0 z-50 bg-[color-mix(in_srgb,var(--color-ink)_58%,transparent)] flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="w-full max-w-2xl bg-[var(--color-surface)] rounded-xl shadow-2xl mt-8 mb-8"
        onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-[var(--color-border)] flex items-center justify-between sticky top-0 bg-[var(--color-surface)] rounded-t-xl z-10">
          <div>
            <div className="text-body font-medium text-[var(--color-text)]">Output docs</div>
            <h2 className="mt-1 font-display text-title leading-tight font-semibold text-[var(--color-text)]">
              {template ? (template.name || "Edit template") : "New output template."}
            </h2>
            <p className="text-body text-[var(--color-text-muted)] mt-1">
              Your file sets all the formatting. The AI only writes the words that go in the blanks.
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" title="Close" className="w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-body font-medium text-[var(--color-text)] mb-1.5">Name</span>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Scope of Work" />
            </label>
            <label className="block">
              <span className="block text-body font-medium text-[var(--color-text)] mb-1.5">Makes</span>
              <Select value={mode} onChange={(e) => setMode(e.target.value as OutputTemplate["mode"])}>
                <option value="per_row">Row: one document per spreadsheet row</option>
                <option value="summary">Summary: one document covering all rows</option>
                <option value="both">Both: choose when you generate</option>
              </Select>
            </label>
          </div>
          <label className="block">
            <span className="block text-body font-medium text-[var(--color-text)] mb-1.5">Description</span>
            <Input value={description} onChange={(e) => setDescription(e.target.value)}
              placeholder="Issued to contractors for turnaround work orders" />
          </label>

          {/* ── Blank template ─────────────────────────────────────────── */}
          <div className="rounded-xl border border-[var(--color-border)] p-3.5">
            <div className="text-body font-medium text-[var(--color-text)] mb-1.5">Blank template: it sets all the formatting</div>
            <div className="flex items-center gap-2 flex-wrap">
              <DropZone variant="compact" accept=".docx,.xlsx" kinds="Word or Excel" what="the blank template" className="min-w-0 flex-1 basis-64"
                chooseLabel={templateFile ? "Replace file" : "Choose a file"} disabled={busy !== null && busy !== "template"}
                busy={busy === "template" ? "Reading the template" : false} onFiles={(fs) => void onTemplatePicked(fs[0])} />
              {templateFile && (
                <span className="inline-flex items-center gap-1.5 text-body font-medium text-[var(--color-text)]">
                  {pickedFiles[templateFile.key]
                    ? <><FileThumb file={pickedFiles[templateFile.key]} size={32} /> {templateFile.name} <span className="font-normal text-[var(--color-text-muted)]">{(pickedFiles[templateFile.key].size / 1024).toFixed(0)} KB</span></>
                    : <><FileText className="w-3.5 h-3.5 text-[var(--color-text-muted)]" /> {templateFile.name}</>}
                  <span className="text-body font-medium px-1.5 py-0.5 rounded bg-[var(--color-surface-2)] border border-[var(--color-border)] text-[var(--color-text-muted)]">
                    {KIND_LABEL[kind]}
                  </span>
                  <button type="button" onClick={clearTemplateFile} disabled={busy !== null} aria-label={`Remove ${templateFile.name}`} title="Remove"
                    className="ui-press shrink-0 h-9 w-9 pointer-coarse:h-11 pointer-coarse:w-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-50">
                    <X aria-hidden className="w-4 h-4" />
                  </button>
                </span>
              )}
            </div>
            {analysisNote && (
              <div className={`mt-2 border-l-[3px] pl-3 py-1 text-body flex items-start gap-2 text-[var(--color-text)] ${
                placeholders.length > 0 ? "border-[var(--state-released)]" : "border-[var(--state-held)]"}`}>
                {placeholders.length > 0 ? <Sparkles className="w-3.5 h-3.5 shrink-0 mt-px" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />}
                <span>{analysisNote}</span>
              </div>
            )}
            {loops.length > 0 && (
              <p className="mt-1.5 text-body text-[var(--color-text-muted)]">
                Repeating blocks detected: {loops.map((l) => `{#${l}}`).join(", ")}. These fill from
                the data rows automatically.
              </p>
            )}
          </div>

          {/* ── Fill points ────────────────────────────────────────────── */}
          {placeholders.length > 0 && (
            <div className="rounded-xl border border-[var(--color-border)] p-3.5">
              <div className="text-body font-medium text-[var(--color-text)] mb-2">
                Fill points: what goes in each blank
              </div>
              <ul className="space-y-2">
                {placeholders.map((p) => (
                  <li key={p.tag} className="rounded-lg border border-[var(--color-border)] p-2.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <code className="text-caption font-mono font-medium text-[var(--color-text)]">{`{${p.tag}}`}</code>
                      <div className="ml-auto inline-flex rounded-lg border border-[var(--color-border)] p-0.5">
                        {([
                          ["data", Database, "From data"],
                          ["ai", Sparkles, "AI writes"],
                          ["static", Type, "Fixed text"],
                        ] as const).map(([k, Icon, label]) => (
                          <button key={k} type="button" onClick={() => updatePlaceholder(p.tag, { kind: k })}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-body font-semibold transition-colors ${
                              p.kind === k ? "bg-[var(--color-surface)] text-[var(--color-text)] ring-1 ring-[var(--color-text-muted)] shadow-sm" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}>
                            <Icon className="w-3 h-3" /> {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    {p.kind === "ai" && (
                      <Input aria-label={`What the AI writes for ${p.tag}`} className="mt-1.5 text-body" value={p.guidance ?? ""}
                        onChange={(e) => updatePlaceholder(p.tag, { guidance: e.target.value })}
                        placeholder="What should the AI write here? e.g. 'Two paragraphs describing the work, referencing the equipment tag.'" />
                    )}
                    {p.kind === "static" && (
                      <Input aria-label={`Fixed text for ${p.tag}`} className="mt-1.5 text-body" value={p.value ?? ""}
                        onChange={(e) => updatePlaceholder(p.tag, { value: e.target.value })}
                        placeholder="Fixed text used in every document" />
                    )}
                    {p.kind === "data" && (
                      <p className="mt-1 text-body text-[var(--color-text-muted)]">
                        Filled from the spreadsheet - the column is matched automatically at generate
                        time (you can correct it there).
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* ── Examples ───────────────────────────────────────────────── */}
          <div className="rounded-xl border border-[var(--color-border)] p-3.5">
            <div className="text-body font-medium text-[var(--color-text)] mb-1.5">Example documents: the voice to copy</div>
            <p className="text-body text-[var(--color-text-muted)] mb-2">
              One or two finished documents. The AI copies their phrasing and level of detail, never their formatting.
            </p>
            <div className="flex items-center gap-2 flex-wrap">
              <DropZone variant="compact" accept=".docx" kinds="Word (.docx)" what="an example" className="min-w-0 basis-full"
                chooseLabel="Add example" disabled={busy !== null && busy !== "example"}
                busy={busy === "example" ? "Reading the example" : false} onFiles={(fs) => void onExamplePicked(fs[0])} />
              {examples.map((ex) => (
                <span key={ex.key} className="inline-flex items-center gap-1.5 text-body font-medium px-2 py-1 rounded-lg bg-[var(--color-surface-2)] border border-[var(--color-border)]">
                  {pickedFiles[ex.key] ? <FileThumb file={pickedFiles[ex.key]} size={28} /> : <FileText className="w-3 h-3" />} {ex.name}
                  {pickedFiles[ex.key] && <span className="font-normal text-[var(--color-text-muted)]">{(pickedFiles[ex.key].size / 1024).toFixed(0)} KB</span>}
                  <button type="button" onClick={() => void removeExample(ex)} disabled={busy !== null} aria-label={`Remove ${ex.name}`}
                    className="ui-hit text-[var(--color-text-muted)] hover:text-[var(--state-overdue-text)] disabled:opacity-50"><Trash2 className="w-3 h-3" /></button>
                </span>
              ))}
            </div>
          </div>
          {uploadError && (
            <p role="alert" className="-mt-2 flex flex-wrap items-center gap-x-2 text-body font-medium text-[var(--state-overdue-text)]">
              {uploadError.file.name} didn&apos;t upload. {friendlyError(uploadError.msg)}
              <button type="button" disabled={busy !== null} onClick={() => void (uploadError.which === "template" ? onTemplatePicked(uploadError.file) : onExamplePicked(uploadError.file))} className="text-[var(--color-accent-text)] hover:underline underline-offset-2">Try again</button>
            </p>
          )}

          <label className="block">
            <span className="block text-body font-medium text-[var(--color-text)] mb-1.5">Standing instructions</span>
            <Textarea rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)}
              className="text-body"
              placeholder="e.g. Written for contractors - never assume tools or scaffolding are provided. Always name the unit and equipment tag in the first sentence. Use our abbreviations (T/A, PSV, MOC)." />
          </label>

          <label className="block">
            <span className="block text-body font-medium text-[var(--color-text)] mb-1.5">File naming</span>
            <Input value={filenamePattern} onChange={(e) => setFilenamePattern(e.target.value)}
              placeholder="SOW-{wo_number}-{unit}" className="text-caption font-mono" />
            <span className="block mt-1 text-body text-[var(--color-text-muted)]">
              Use any fill point in braces. Blank = the template name plus a number.
            </span>
          </label>

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button onClick={() => void save()} disabled={busy !== null}>
              {busy === "save" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}{" "}{busy === "save" ? "Saving" : "Save template"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
