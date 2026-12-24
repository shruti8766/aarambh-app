import React, { useState, useEffect, useRef } from 'react';
import { Plus, Trash2, FileText, ArrowLeft, Check, Save } from 'lucide-react';
import { CloudNote } from '../types';
import { format, parseISO, isValid } from 'date-fns';
import { v4 as uuidv4 } from 'uuid';
import { doc, setDoc, deleteDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  buildFirestoreErrorInfo,
  OperationType,
} from '../lib/firestoreErrorHandler';
import { useAppData } from '../context/AppDataContext';
import { useBackLayer } from '../lib/backButton';

const NOTES_COLLECTION = 'notes';
const NOTES_STORAGE_KEY = 'aarambh_infra_notes';
const MIGRATION_FLAG_KEY = 'aarambh_infra_notes_migrated_v1';

const normalizeIsoTimestamp = (value: unknown): string => {
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString().slice(0, 64);
    }
    return value.slice(0, 64);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (value && typeof value === 'object' && 'toDate' in value) {
    const maybeTs = value as { toDate?: () => Date };
    if (typeof maybeTs.toDate === 'function') {
      return maybeTs.toDate().toISOString();
    }
  }
  return new Date().toISOString();
};

const normalizeNote = (raw: any, fallbackId?: string): CloudNote => {
  const updatedAt = normalizeIsoTimestamp(raw?.updatedAt);
  const createdAt = raw?.createdAt
    ? normalizeIsoTimestamp(raw.createdAt)
    : updatedAt;

  return {
    id: String(raw?.id || fallbackId || uuidv4())
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 128),
    title: typeof raw?.title === 'string' ? raw.title.slice(0, 200) : '',
    content: typeof raw?.content === 'string' ? raw.content.slice(0, 20000) : '',
    createdAt,
    updatedAt,
  };
};

const loadLocalNotes = (): CloudNote[] => {
  try {
    const raw = localStorage.getItem(NOTES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => normalizeNote(item))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch {
    return [];
  }
};

const saveLocalMirror = (notes: CloudNote[]): void => {
  try {
    // Store with numeric updatedAt for backward compatibility with existing getNotes()
    const compatible = notes.map((n) => ({
      id: n.id,
      title: n.title,
      content: n.content,
      createdAt: n.createdAt,
      updatedAt: Date.parse(n.updatedAt) || Date.now(),
    }));
    localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(compatible));
  } catch {
    // Ignore storage quota errors
  }
};

const formatNoteDate = (iso: string): string => {
  try {
    const parsed = parseISO(iso);
    if (isValid(parsed)) return format(parsed, 'MMM dd');
  } catch {
    // Fallback
  }
  return '';
};

const formatSavedTimestamp = (iso: string): string => {
  try {
    const parsed = parseISO(iso);
    if (!isValid(parsed)) return '';
    const now = new Date();
    const sameDay =
      parsed.getFullYear() === now.getFullYear() &&
      parsed.getMonth() === now.getMonth() &&
      parsed.getDate() === now.getDate();
    return sameDay ? format(parsed, 'h:mm a') : format(parsed, 'MMM dd, h:mm a');
  } catch {
    return '';
  }
};

export function Notepad() {
  const { notesRaw: notes, setNotesRaw: setNotes, syncErrors, hasSyncedOnce, markCollectionSynced } = useAppData();
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(() =>
    notes.length > 0 ? notes[0].id : null
  );
  const [draftTitle, setDraftTitle] = useState(() =>
    notes.length > 0 ? notes[0].title : ''
  );
  const [draftContent, setDraftContent] = useState(() =>
    notes.length > 0 ? notes[0].content : ''
  );
  const [localSyncFailed, setLocalSyncFailed] = useState(false);
  const syncStatus: 'synced' | 'local' =
    localSyncFailed || syncErrors.notes || !hasSyncedOnce ? 'local' : 'synced';
  const setSyncStatus = (status: 'synced' | 'local') => {
    setLocalSyncFailed(status === 'local');
    markCollectionSynced('notes', status === 'synced', status === 'local' ? 'Cloud sync unavailable.' : undefined);
  };
  const [noteToDeleteId, setNoteToDeleteId] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<'list' | 'editor'>('list');

  const selectedNoteIdRef = useRef<string | null>(selectedNoteId);

  useEffect(() => {
    selectedNoteIdRef.current = selectedNoteId;
  }, [selectedNoteId]);

  // Keep selected note in sync if notes arrive from initial getDocs or manual refresh
  useEffect(() => {
    const currentSelected = selectedNoteIdRef.current;
    if (!currentSelected && notes.length > 0) {
      setSelectedNoteId(notes[0].id);
      setDraftTitle(notes[0].title);
      setDraftContent(notes[0].content);
    } else if (currentSelected && !notes.some((n) => n.id === currentSelected)) {
      if (notes.length > 0) {
        setSelectedNoteId(notes[0].id);
        setDraftTitle(notes[0].title);
        setDraftContent(notes[0].content);
      } else {
        setSelectedNoteId(null);
        setDraftTitle('');
        setDraftContent('');
      }
    }
  }, [notes]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && noteToDeleteId) {
        setNoteToDeleteId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [noteToDeleteId]);

  // Close mobile editor & delete confirmation via browser/Android Back button
  useBackLayer(mobileView === 'editor', () => {
    void handleBackToList();
  });
  useBackLayer(noteToDeleteId !== null, () => {
    setNoteToDeleteId(null);
  });

  const handleSelectNote = (note: CloudNote, openEditorOnMobile = false) => {
    setSelectedNoteId(note.id);
    setDraftTitle(note.title);
    setDraftContent(note.content);
    if (openEditorOnMobile) {
      setMobileView('editor');
    }
  };

  const handleBackToList = async () => {
    await handleSaveNote();
    setMobileView('list');
  };

  const handleCreateNote = async () => {
    const nowIso = new Date().toISOString();
    const newNote: CloudNote = {
      id: uuidv4(),
      title: 'New Note',
      content: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    setNotes((prev) => {
      const updated = [newNote, ...prev];
      saveLocalMirror(updated);
      return updated;
    });
    handleSelectNote(newNote, true);

    try {
      await setDoc(doc(db, NOTES_COLLECTION, newNote.id), newNote, {
        merge: true,
      });
      setSyncStatus('synced');
    } catch (error) {
      const info = buildFirestoreErrorInfo(
        error,
        OperationType.CREATE,
        `${NOTES_COLLECTION}/${newNote.id}`
      );
      console.error('Firestore Error: ', JSON.stringify(info));
      setSyncStatus('local');
    }
  };

  const handleSaveNote = async () => {
    if (!selectedNoteId) return;
    const noteToUpdate = notes.find((n) => n.id === selectedNoteId);
    if (!noteToUpdate) return;

    const cleanTitle = draftTitle.slice(0, 200);
    const cleanContent = draftContent.slice(0, 20000);

    // Avoid redundant Firestore writes when nothing changed
    if (
      cleanTitle === noteToUpdate.title &&
      cleanContent === noteToUpdate.content
    ) {
      return;
    }

    const updatedNote: CloudNote = {
      id: noteToUpdate.id,
      title: cleanTitle,
      content: cleanContent,
      createdAt: noteToUpdate.createdAt,
      updatedAt: new Date().toISOString(),
    };

    setNotes((prev) => {
      const updatedList = prev
        .map((n) => (n.id === updatedNote.id ? updatedNote : n))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      saveLocalMirror(updatedList);
      return updatedList;
    });

    try {
      await setDoc(doc(db, NOTES_COLLECTION, updatedNote.id), updatedNote, {
        merge: true,
      });
      setSyncStatus('synced');
    } catch (error) {
      const info = buildFirestoreErrorInfo(
        error,
        OperationType.UPDATE,
        `${NOTES_COLLECTION}/${updatedNote.id}`
      );
      console.error('Firestore Error: ', JSON.stringify(info));
      setSyncStatus('local');
    }
  };

  const requestDeleteNote = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setNoteToDeleteId(id);
  };

  const confirmDeleteNote = async () => {
    if (!noteToDeleteId) return;
    const id = noteToDeleteId;
    setNoteToDeleteId(null);

    const updated = notes.filter((n) => n.id !== id);
    setNotes((prev) => {
      const next = prev.filter((n) => n.id !== id);
      saveLocalMirror(next);
      return next;
    });

    if (selectedNoteIdRef.current === id) {
      if (updated.length > 0) {
        handleSelectNote(updated[0], false);
      } else {
        setSelectedNoteId(null);
        setDraftTitle('');
        setDraftContent('');
      }
      setMobileView('list');
    }

    try {
      await deleteDoc(doc(db, NOTES_COLLECTION, id));
      setSyncStatus('synced');
    } catch (error) {
      const info = buildFirestoreErrorInfo(
        error,
        OperationType.DELETE,
        `${NOTES_COLLECTION}/${id}`
      );
      console.error('Firestore Error: ', JSON.stringify(info));
      setSyncStatus('local');
    }
  };

  const sortedNotes = [...notes].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt)
  );

  const activeNote = selectedNoteId
    ? notes.find((n) => n.id === selectedNoteId) || null
    : null;
  const hasUnsavedChanges =
    activeNote !== null &&
    (draftTitle.slice(0, 200) !== activeNote.title ||
      draftContent.slice(0, 20000) !== activeNote.content);

  const renderEmptyState = () => (
    <div className="flex-1 flex flex-col items-center justify-center px-6 py-12 text-center">
      <FileText
        size={28}
        strokeWidth={1.4}
        className="text-slate-300 mb-3"
        aria-hidden="true"
      />
      <h3 className="text-sm font-semibold text-slate-900">
        No notes recorded
      </h3>
      <p className="text-xs text-slate-500 mt-1 max-w-[240px] leading-relaxed">
        Keep site logs, client instructions, or vehicle reminders here.
      </p>
      <button
        type="button"
        onClick={handleCreateNote}
        className="mt-5 inline-flex items-center gap-1.5 bg-slate-900 text-white hover:bg-slate-800 text-xs font-medium px-4 py-2 rounded-lg transition-colors active:scale-95 cursor-pointer"
      >
        <Plus size={14} />
        Create Note
      </button>
    </div>
  );

  return (
    <>
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm flex flex-col md:flex-row h-[calc(100dvh-11.5rem)] md:h-[calc(100vh-180px)] overflow-hidden">
        {/* Left Pane - Note List */}
        <div
          className={`${
            mobileView === 'editor' ? 'hidden md:flex' : 'flex'
          } w-full md:w-72 md:border-r md:border-slate-200/80 flex-col h-full bg-white md:bg-slate-50/40 shrink-0`}
        >
          {/* Clean Header Bar */}
          <div className="px-3.5 py-3 border-b border-slate-200/80 flex items-center justify-between gap-2 bg-white shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                Notes
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-400">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    syncStatus === 'synced' ? 'bg-emerald-500' : 'bg-amber-400'
                  }`}
                />
                {syncStatus === 'synced' ? 'Synced' : 'Local'}
              </span>
            </div>
            <button
              type="button"
              onClick={handleCreateNote}
              className="inline-flex items-center gap-1 bg-slate-900 text-white hover:bg-slate-800 text-xs font-medium px-3 py-1.5 rounded-lg transition-colors active:scale-95 cursor-pointer shrink-0"
            >
              <Plus size={13} />
              New
            </button>
          </div>

          {/* Note List Items */}
          <div className="flex-1 overflow-y-auto p-2.5 md:p-2 flex flex-col">
            {sortedNotes.length > 0 ? (
              <div className="space-y-2 md:space-y-1">
                {sortedNotes.map((note) => {
                  const isSelected = selectedNoteId === note.id;
                  return (
                    <div
                      key={note.id}
                      onClick={() => handleSelectNote(note, true)}
                      className={`border rounded-xl p-3 cursor-pointer transition-all group ${
                        isSelected
                          ? 'border-slate-200/80 bg-white md:border-slate-900/15 md:shadow-sm md:ring-1 md:ring-slate-900/5'
                          : 'border-slate-200/80 bg-white md:border-transparent md:bg-transparent md:hover:bg-white md:hover:border-slate-200/80'
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="text-sm font-semibold text-slate-900 truncate flex-1">
                          {note.title || 'Untitled'}
                        </h3>
                        <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                          {formatNoteDate(note.updatedAt)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p className="text-xs text-slate-500 truncate flex-1">
                          {note.content.trim() || 'No content'}
                        </p>
                        <button
                          type="button"
                          onClick={(e) => requestDeleteNote(note.id, e)}
                          aria-label="Delete note"
                          title="Delete note"
                          className="hidden md:inline-flex opacity-0 group-hover:opacity-100 p-1 -mr-1 rounded text-slate-400 hover:text-rose-500 transition-all cursor-pointer shrink-0"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <>
                <div className="md:hidden flex-1 flex">
                  {renderEmptyState()}
                </div>
                <div className="hidden md:flex flex-1 flex-col items-center justify-center p-6 text-center text-slate-400">
                  <FileText
                    size={22}
                    strokeWidth={1.4}
                    className="mb-2 text-slate-300"
                    aria-hidden="true"
                  />
                  <p className="text-xs">No notes yet</p>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Right Pane - Editor View */}
        <div
          className={`${
            mobileView === 'list' ? 'hidden md:flex' : 'flex'
          } flex-1 flex-col h-full bg-white min-w-0`}
        >
          {selectedNoteId && activeNote ? (
            <>
              {/* Mobile Back Bar */}
              <div className="md:hidden px-3 py-2.5 border-b border-slate-100 flex items-center justify-between shrink-0">
                <button
                  type="button"
                  onClick={handleBackToList}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 py-1 pr-2 cursor-pointer"
                >
                  <ArrowLeft size={15} />
                  All Notes
                </button>
                <button
                  type="button"
                  onClick={handleSaveNote}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 px-2.5 py-1 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  <Save size={13} />
                  Save
                </button>
              </div>

              {/* Title Input */}
              <div className="px-4 pt-4 pb-2 md:px-6 md:pt-5 md:pb-3 flex items-center justify-between gap-3 shrink-0">
                <input
                  type="text"
                  maxLength={200}
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  onBlur={handleSaveNote}
                  placeholder="Note title"
                  className="text-lg font-bold text-slate-900 border-none outline-none w-full focus:ring-0 placeholder:text-slate-300 bg-transparent"
                />
                <button
                  type="button"
                  onClick={handleSaveNote}
                  className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 text-white rounded-lg text-xs font-medium hover:bg-slate-800 active:scale-95 transition-all cursor-pointer shrink-0"
                >
                  <Save size={13} />
                  Save
                </button>
              </div>

              <div className="mx-4 md:mx-6 border-t border-slate-100" />

              {/* Body Textarea */}
              <textarea
                maxLength={20000}
                value={draftContent}
                onChange={(e) => setDraftContent(e.target.value)}
                onBlur={handleSaveNote}
                placeholder="Start writing..."
                className="flex-1 px-4 py-3 md:px-6 md:py-4 text-sm leading-relaxed text-slate-700 border-none outline-none resize-none focus:ring-0 placeholder:text-slate-300 bg-transparent"
              />

              {/* Footer Status & Delete */}
              <div className="px-4 py-2.5 md:px-6 md:py-3 border-t border-slate-100 flex items-center justify-between gap-2 shrink-0 bg-white">
                <button
                  type="button"
                  onClick={(e) => requestDeleteNote(activeNote.id, e)}
                  aria-label="Delete note"
                  title="Delete note"
                  className="p-1.5 -ml-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 transition-colors cursor-pointer"
                >
                  <Trash2 size={15} />
                </button>
                <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 tabular-nums">
                  {hasUnsavedChanges ? (
                    'Unsaved changes'
                  ) : (
                    <>
                      <Check size={12} className="text-slate-400" />
                      Saved {formatSavedTimestamp(activeNote.updatedAt)}
                    </>
                  )}
                </span>
              </div>
            </>
          ) : (
            renderEmptyState()
          )}
        </div>
      </div>

      {/* Delete Note Confirmation Modal */}
      {noteToDeleteId && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 pt-[max(env(safe-area-inset-top),2.5rem)] pb-[env(safe-area-inset-bottom)] bg-black/50 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl w-full max-w-sm max-h-[85dvh] overflow-y-auto shadow-2xl border border-slate-100 animate-in zoom-in-95 duration-200">
            <div className="p-6 text-center border-b border-slate-100">
              <div className="w-12 h-12 bg-rose-50 text-rose-500 rounded-xl flex items-center justify-center mx-auto mb-4">
                <Trash2 size={22} />
              </div>
              <h3 className="text-base font-bold text-slate-900 tracking-tight mb-1">
                Delete Note
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                Delete this note permanently? This action cannot be undone.
              </p>
            </div>
            <div className="p-3 bg-slate-50 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setNoteToDeleteId(null)}
                className="bg-white text-slate-700 text-xs font-semibold py-2.5 rounded-xl border border-slate-200 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDeleteNote}
                className="bg-rose-600 text-white text-xs font-semibold py-2.5 rounded-xl hover:bg-rose-700 transition-colors active:scale-95 cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
