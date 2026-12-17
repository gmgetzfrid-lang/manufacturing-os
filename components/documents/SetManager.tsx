"use client";
import { useToast } from "@/components/providers/ToastProvider";

import React, { useCallback, useEffect, useState } from 'react';
import { 
  X, Plus, Layers, 
  Trash2, BookOpen, CheckCircle2,
  AlertCircle, Loader2, Search
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { orStartsWith, orTag, readEach } from "@/lib/orFilter";
import { bestDocs, pickRead, pickTerm } from "@/lib/docPick";
import { DocumentSet, DocumentRecord } from '@/types/schema';
import { useEscapeClose } from "@/components/documents/useEscapeClose";

interface SetManagerProps {
  isOpen: boolean;
  onClose: () => void;
  libraryId: string;
}

export default function SetManager({ isOpen, onClose, libraryId }: SetManagerProps) {
  // Escape closes this dialog (only the top one when they stack).
  useEscapeClose(() => onClose(), isOpen);
  // Data State
  const { showToast } = useToast();
  const [sets, setSets] = useState<DocumentSet[]>([]);
  const [activeSet, setActiveSet] = useState<DocumentSet | null>(null);
  const [setDocs, setSetDocs] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [docsLoading, setDocsLoading] = useState(false);

  // UI State
  const [mode, setMode] = useState<'list' | 'create' | 'edit'>('list');
  const [inputValue, setInputValue] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [searchResults, setSearchResults] = useState<DocumentRecord[]>([]);

  // --- 1. INITIAL LOAD ---
  const fetchSets = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await supabase.from('document_sets').select('*').eq('library_id', libraryId);
      setSets((data || []).map(r => ({
        id: r.id, libraryId: r.library_id, title: r.title,
        currentSetRev: r.current_set_rev, sheetCount: r.sheet_count, assetIndex: r.asset_index,
      } as DocumentSet)));
    } catch (e) {
      console.error("Failed to load sets", e);
    } finally {
      setLoading(false);
    }
  }, [libraryId]);

  useEffect(() => {
    if (isOpen) fetchSets();
  }, [isOpen, fetchSets]);

  // --- 2. LOAD BINDER CONTENT ---
  const selectSet = async (set: DocumentSet) => {
    setActiveSet(set);
    setMode('edit');
    setDocsLoading(true);
    try {
      const { data } = await supabase.from('documents').select('*').eq('set_id', set.id).order('sheet_number', { ascending: true });
      setSetDocs((data || []).map(r => ({
        id: r.id, orgId: r.org_id, libraryId: r.library_id, documentNumber: r.document_number,
        title: r.title, rev: r.rev, status: r.status, setId: r.set_id,
        sheetNumber: r.sheet_number, sheetTotal: r.sheet_total,
      } as DocumentRecord)));
    } catch (e) {
      console.error(e);
    } finally {
      setDocsLoading(false);
    }
  };

  // --- 3. ACTIONS ---
  const handleCreateSet = async () => {
    if (!inputValue) return;
    try {
      const { error: insErr } = await supabase.from('document_sets').insert({
        title: inputValue, library_id: libraryId,
        current_set_rev: '0', sheet_count: 0, asset_index: {},
      });
      if (insErr) throw insErr;
      setInputValue('');
      setMode('list');
      fetchSets();
    } catch {
      showToast({ type: "error", title: "Failed to create set" });
    }
  };

  const handleSearchDocs = async (term: string) => {
    setSearchTerm(term);
    // Two characters is a tag ("v4"); a number starts to narrow at three.
    const typed = pickTerm(term);
    const tag = orTag(["document_number"], typed);
    if (typed.length < (tag ? 2 : 3)) return;
    try {
      type Row = { id: string; document_number: string | null; title: string | null; rev: string | null; status: string | null };
      const base = () => supabase
        .from('documents')
        .select('id, document_number, title, rev, status')
        .eq('library_id', libraryId);
      // The number starts with what was typed, as before; a tag typed is
      // also found however the number writes it ("v4" finds V-4-...), in a
      // read of its own so the other rows can't crowd it out.
      const rows: Row[] = tag
        ? bestDocs(await readEach<Row>([tag, orStartsWith(["document_number"], typed)], (f) => base().or(f).limit(pickRead(10))), typed, 10)
        : (((await base().ilike('document_number', `${typed}%`).limit(10)).data || []) as Row[]);
      setSearchResults(rows.map(r => ({
        id: r.id, documentNumber: r.document_number, title: r.title, rev: r.rev, status: r.status,
      } as DocumentRecord)));
    } catch (e) { console.error(e); }
  };

  const addToSet = async (docRecord: DocumentRecord) => {
    if (!activeSet?.id || !docRecord.id) return;
    try {
      const newSheetNum = setSetDocs.length + 1;
      const newCount = (activeSet.sheetCount || 0) + 1;
      const { error: docErr } = await supabase.from('documents').update({
        set_id: activeSet.id, sheet_number: newSheetNum, sheet_total: newCount,
      }).eq('id', docRecord.id);
      if (docErr) throw docErr;
      const { error: setErr } = await supabase.from('document_sets').update({ sheet_count: newCount }).eq('id', activeSet.id);
      if (setErr) throw setErr;
      setActiveSet({ ...activeSet, sheetCount: newCount });
      setSetDocs(prev => [...prev, { ...docRecord, sheetNumber: newSheetNum }]);
      setSearchTerm('');
      setSearchResults([]);
    } catch {
      showToast({ type: "error", title: "Failed to add document to set" });
    }
  };

  const removeFromSet = async (docRecord: DocumentRecord) => {
    if (!activeSet || !docRecord.id) return;
    try {
      const { error: rmErr } = await supabase.from('documents').update({
        set_id: null, sheet_number: null, sheet_total: null,
      }).eq('id', docRecord.id);
      if (rmErr) throw rmErr;
      setSetDocs(prev => prev.filter(d => d.id !== docRecord.id));
    } catch { showToast({ type: "error", title: "Remove failed" }); }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[color-mix(in_srgb,var(--color-ink)_58%,transparent)] animate-in fade-in duration-200">
      <div className="w-full max-w-4xl bg-[var(--color-surface)] rounded-lg shadow-2xl border border-[var(--color-border)] overflow-hidden flex flex-col h-[80vh] animate-in fade-in zoom-in-95">
        
        {/* HEADER */}
        <div className="h-16 border-b border-[var(--color-border)] flex items-center justify-between px-6 bg-[var(--color-surface-2)]/50 shrink-0">
          <div className="flex items-center">
            <BookOpen className="w-5 h-5 mr-3 text-[var(--color-text-muted)]" />
            <div>
              <h2 className="text-reading font-medium text-[var(--color-text)]">Binder management</h2>
              <p className="text-body text-[var(--color-text-muted)] font-medium">Manage Document Sets & P&ID Packs</p>
            </div>
          </div>
          <button aria-label="Close" onClick={onClose} className="ui-hit"><X className="w-5 h-5 text-[var(--color-text-faint)] hover:text-[var(--color-text-muted)]" /></button>
        </div>

        <div className="flex flex-1 overflow-hidden">
          
          {/* LEFT SIDEBAR: SET LIST */}
          <div className="w-72 border-r border-[var(--color-border)] bg-[var(--color-surface-2)] flex flex-col">
            <div className="p-4 border-b border-[var(--color-border)]">
              <button 
                onClick={() => setMode('create')}
                className="w-full py-2 bg-[var(--color-accent)] text-[var(--color-accent-fg)] rounded-lg text-body font-medium hover:bg-[var(--color-accent-hover)] flex items-center justify-center"
              >
                <Plus className="w-3 h-3 mr-2" /> New Binder
              </button>
            </div>
            
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {loading && (
                <div className="p-3 text-body text-[var(--color-text-faint)]">Loading binders...</div>
              )}
              {sets.map(set => (
                <div 
                  key={set.id}
                  onClick={() => selectSet(set)}
                  className={`p-3 rounded-lg cursor-pointer border transition-all ${activeSet?.id === set.id ? 'bg-[var(--color-surface)] border-[var(--color-main)]/30 shadow-sm ring-1 ring-[var(--color-main)]/20' : 'bg-transparent border-transparent hover:bg-[var(--color-surface-2)]'}`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-medium text-body text-[var(--color-text)] truncate">{set.title}</span>
                    <span className="text-body bg-[var(--color-surface-2)] px-1.5 rounded text-[var(--color-text-muted)]">Rev {set.currentSetRev}</span>
                  </div>
                  <div className="flex items-center text-body text-[var(--color-text-faint)]">
                    <Layers className="w-3 h-3 mr-1" /> {set.sheetCount || 0} Sheets
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* RIGHT PANEL: CONTENT */}
          <div className="flex-1 flex flex-col bg-[var(--color-surface)] relative">
            
            {/* CREATE MODE */}
            {mode === 'create' && (
              <div className="flex flex-col items-center justify-center h-full p-10">
                <div className="w-full max-w-sm">
                  <h3 className="text-body font-medium text-[var(--color-text)] mb-4">Create a new document set</h3>
                  <label className="text-body font-medium text-[var(--color-text-muted)] mb-1 block">Set Title</label>
                  <input aria-label="Set title" 
                    value={inputValue}
                    onChange={(e) => setInputValue(e.target.value)}
                    className="w-full p-3 border border-[var(--color-border)] rounded-lg mb-4 focus:ring-2 focus:ring-[var(--color-accent-ring)] outline-none"
                    placeholder="e.g. Unit 100 P&ID Master Set"
                    autoFocus
                  />
                  <div className="flex space-x-2">
                    <button onClick={() => setMode('list')} className="flex-1 py-3 border rounded-lg font-medium text-body text-[var(--color-text-muted)]">Cancel</button>
                    <button onClick={handleCreateSet} className="flex-1 py-3 bg-[var(--color-accent)] text-[var(--color-accent-fg)] hover:bg-[var(--color-accent-hover)] rounded-lg font-medium text-body">Create</button>
                  </div>
                </div>
              </div>
            )}

            {/* EDIT MODE */}
            {mode === 'edit' && activeSet && (
              <div className="flex flex-col h-full">
                {/* TOOLBAR */}
                <div className="h-14 border-b border-[var(--color-border)] flex items-center justify-between px-6 shrink-0">
                  <h3 className="font-medium text-[var(--color-text)]">{activeSet.title} <span className="text-[var(--color-text-faint)] font-normal ml-2">Table of Contents</span></h3>
                  <div className="relative group">
                    <div className="flex items-center border border-[var(--color-border)] rounded-lg px-3 py-1.5 bg-[var(--color-surface-2)] focus-within:bg-[var(--color-surface)] focus-within:ring-2 ring-[var(--color-accent-ring)] transition-all">
                      <Search className="w-4 h-4 text-[var(--color-text-faint)] mr-2" />
                      <input type="search" aria-label="Search to add sheet" 
                        className="bg-transparent outline-none text-body w-64" 
                        placeholder="Search to add sheet..." 
                        value={searchTerm}
                        onChange={(e) => handleSearchDocs(e.target.value)}
                      />
                    </div>
                    {/* DROPDOWN RESULTS */}
                    {searchResults.length > 0 && (
                      <div className="absolute top-full right-0 w-80 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-lg shadow-xl mt-2 p-1 z-50 animate-in fade-in zoom-in-95 duration-150">
                        {searchResults.map(res => (
                          <div key={res.id} onClick={() => addToSet(res)} className="p-2 hover:bg-[var(--color-surface-2)] rounded cursor-pointer flex justify-between items-center group">
                            <div className="flex flex-col truncate">
                              <span className="text-body font-medium text-[var(--color-text)]">{res.documentNumber}</span>
                              <span className="text-body text-[var(--color-text-faint)] truncate w-48">{res.title}</span>
                            </div>
                            <Plus className="w-4 h-4 text-[var(--color-text-faint)] group-hover:text-[var(--color-text-muted)]" />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* SHEET GRID */}
                <div className="flex-1 overflow-y-auto p-6 bg-[var(--color-surface-2)]/30">
                  {docsLoading ? (
                    <div className="flex justify-center p-10"><Loader2 className="w-8 h-8 animate-spin text-[var(--color-text-faint)]" /></div>
                  ) : setDocs.length === 0 ? (
                    <div className="text-center p-10 border-2 border-dashed border-[var(--color-border)] rounded-xl">
                      <Layers className="w-12 h-12 text-[var(--color-text-faint)] mx-auto mb-3" />
                      <p className="text-[var(--color-text-muted)] font-medium">Binder is Empty</p>
                      <p className="text-[var(--color-text-faint)] text-body">Search documents above to add them to this set.</p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px] text-left">
                      <thead className="text-body font-medium text-[var(--color-text-faint)] border-b border-[var(--color-border)]">
                        <tr>
                          <th className="px-4 py-2 w-16">Seq</th>
                          <th className="px-4 py-2">Document</th>
                          <th className="px-4 py-2 w-20">Rev</th>
                          <th className="px-4 py-2 w-24">Status</th>
                          <th className="px-4 py-2 w-16"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-border)]">
                        {setDocs.map((doc, idx) => (
                          <tr key={doc.id} className="bg-[var(--color-surface)] hover:bg-[var(--color-surface-2)] transition-colors">
                            <td className="px-4 py-3">
                              <div className="w-8 h-8 rounded bg-[var(--color-surface-2)] flex items-center justify-center font-display font-semibold tabular-nums text-[var(--color-text-muted)] text-body border border-[var(--color-border)]">
                                {idx + 1}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-col">
                                <span className="text-body font-medium text-[var(--color-text)]">{doc.documentNumber}</span>
                                <span className="text-body text-[var(--color-text-muted)]">{doc.title}</span>
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <span className="bg-[var(--color-surface-2)] text-[var(--color-text)] px-2 py-0.5 rounded text-body font-medium border border-[var(--color-border)]">{doc.rev}</span>
                            </td>
                            <td className="px-4 py-3">
                              {doc.status === 'Locked' ? <span className="text-[var(--state-overdue)] text-caption font-medium flex items-center"><AlertCircle className="w-3 h-3 mr-1" /> Locked</span> : <span className="text-[var(--state-released)] text-caption font-medium flex items-center"><CheckCircle2 className="w-3 h-3 mr-1" /> Active</span>}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button onClick={() => removeFromSet(doc)} aria-label={`Remove ${doc.documentNumber || doc.title || "this document"} from the set`} className="ui-hit p-2 text-[var(--color-text-faint)] hover:text-[var(--state-overdue)] transition-colors"><Trash2 className="w-4 h-4" /></button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {mode === 'list' && (
              <div className="h-full flex flex-col items-center justify-center text-[var(--color-text-faint)]">
                <BookOpen className="w-16 h-16 mb-4 opacity-20" />
                <p>Select a Binder to View Contents</p>
              </div>
            )}

          </div>
        </div>
      </div>
    </div>
  );
}
