import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bold,
  Download,
  FileUp,
  Italic,
  List,
  Pin,
  Plus,
  Printer,
  Save,
  Search,
  Trash2,
} from 'lucide-react';
import { t } from '../i18n/translations';
import { deleteStudyNote, restoreNotesBackup, saveStudyNote } from '../services/firestoreData';
import { exportNoteToPdf } from '../services/pdfExport';
import type { LanguageCode, StudyDocument, StudyNote, UserProfile } from '../types/studymind';

interface NotesViewProps {
  uid: string;
  profile: UserProfile;
  language: LanguageCode;
  notes: StudyNote[];
  documents: StudyDocument[];
  onManageSubjects?: () => void;
}

function sanitizeBasicHtml(raw: string): string {
  const doc = new DOMParser().parseFromString(raw || '', 'text/html');
  const allowedTags = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'UL', 'OL', 'LI', 'P', 'BR', 'H2', 'H3', 'DIV']);
  const walk = (node: Node): void => {
    const children = Array.from(node.childNodes);
    for (const child of children) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as HTMLElement;
        if (!allowedTags.has(el.tagName)) {
          const span = doc.createTextNode(el.textContent || '');
          node.replaceChild(span, el);
        } else {
          Array.from(el.attributes).forEach((attr) => el.removeAttribute(attr.name));
          walk(el);
        }
      }
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}

export const NotesView: React.FC<NotesViewProps> = ({
  uid,
  profile,
  language,
  notes,
  documents,
  onManageSubjects,
}) => {
  const [selectedId, setSelectedId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('all');

  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState(profile.subjects[0] || 'General');
  const [chapter, setChapter] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [pinned, setPinned] = useState(false);
  const [linkedDocId, setLinkedDocId] = useState('');
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'dirty'>('saved');
  const [backupNotice, setBackupNotice] = useState('');

  const editorRef = useRef<HTMLDivElement | null>(null);
  const dirtyRef = useRef(false);

  const sortedNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...notes]
      .filter((n) => (subjectFilter === 'all' ? true : n.subject === subjectFilter))
      .filter(
        (n) =>
          !q ||
          n.title.toLowerCase().includes(q) ||
          n.plainText.toLowerCase().includes(q) ||
          n.tags.some((tg) => tg.toLowerCase().includes(q)),
      )
      .sort((a, b) => Number(b.pinned) - Number(a.pinned));
  }, [notes, search, subjectFilter]);

  const activeNote = useMemo(() => notes.find((n) => n.id === selectedId) || null, [notes, selectedId]);

  useEffect(() => {
    if (!selectedId && notes.length > 0) {
      setSelectedId(notes[0].id);
    }
  }, [notes, selectedId]);

  useEffect(() => {
    if (!activeNote) return;
    dirtyRef.current = false;
    setTitle(activeNote.title);
    setSubject(activeNote.subject || 'General');
    setChapter(activeNote.chapter || '');
    setTagsInput((activeNote.tags || []).join(', '));
    setPinned(Boolean(activeNote.pinned));
    setLinkedDocId(activeNote.linkedDocumentId || '');
    if (editorRef.current) {
      editorRef.current.innerHTML = sanitizeBasicHtml(activeNote.content || activeNote.plainText || '');
    }
    setSaveState('saved');
  }, [activeNote?.id]);

  const persistCurrentNote = async () => {
    if (!title.trim()) return;
    setSaveState('saving');
    const html = sanitizeBasicHtml(editorRef.current?.innerHTML || '');
    const plain = (editorRef.current?.innerText || '').trim();
    const tags = tagsInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10);
    const linkedDoc = documents.find((d) => d.id === linkedDocId);

    const id = await saveStudyNote(
      uid,
      {
        title: title.trim(),
        content: html,
        plainText: plain,
        subject,
        chapter: chapter.trim(),
        tags,
        pinned,
        linkedDocumentId: linkedDoc?.id || '',
        linkedDocumentTitle: linkedDoc?.title || '',
      },
      selectedId || undefined,
    );
    if (!selectedId) setSelectedId(id);
    dirtyRef.current = false;
    setSaveState('saved');
  };

  // Debounced autosave (1.2s after edits)
  useEffect(() => {
    if (!dirtyRef.current || !title.trim()) return;
    const timer = window.setTimeout(() => {
      void persistCurrentNote();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [title, subject, chapter, tagsInput, pinned, linkedDocId, saveState]);

  const handleNewNote = async () => {
    const newId = await saveStudyNote(uid, {
      title: 'Untitled Study Note',
      content: '<p></p>',
      plainText: '',
      subject: profile.subjects[0] || 'General',
      chapter: '',
      tags: [],
      pinned: false,
      linkedDocumentId: '',
      linkedDocumentTitle: '',
    });
    setSelectedId(newId);
    setTitle('Untitled Study Note');
    if (editorRef.current) editorRef.current.innerHTML = '';
    setSaveState('saved');
  };

  const applyFormat = (cmd: string, value?: string) => {
    document.execCommand(cmd, false, value);
    dirtyRef.current = true;
    setSaveState('dirty');
  };

  const handleBackupDownload = () => {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), notes }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `studymind-notes-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRestoreUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as { notes?: Array<Partial<StudyNote>> };
      if (!Array.isArray(parsed.notes)) {
        setBackupNotice('Invalid backup file format.');
        return;
      }
      const count = await restoreNotesBackup(uid, parsed.notes);
      setBackupNotice(`Restored ${count} notes to your library.`);
    } catch {
      setBackupNotice('Failed to restore notes backup.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      {/* Top toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Notes & Organization</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Auto-saving rich-text study notes · PDF linking · Backup & PDF export
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 no-print">
          <button
            type="button"
            onClick={handleBackupDownload}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            Backup JSON
          </button>
          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
            <FileUp className="w-3.5 h-3.5" />
            Restore
            <input type="file" accept="application/json" className="hidden" onChange={handleRestoreUpload} />
          </label>
          <button
            type="button"
            onClick={() => void handleNewNote()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800"
          >
            <Plus className="w-3.5 h-3.5" />
            {t(language, 'newNote')}
          </button>
        </div>
      </div>

      {backupNotice && (
        <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 p-3 text-xs text-blue-800 dark:text-blue-200">
          {backupNotice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Note List */}
        <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 no-print">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search notes or tags..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
          </div>

          <div className="flex items-center gap-2">
            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              aria-label="Filter notes by subject"
              className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            >
              <option value="all">All Subjects</option>
              {(profile.subjects.length ? profile.subjects : ['General']).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            {onManageSubjects && (
              <button
                type="button"
                onClick={onManageSubjects}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-blue-700 dark:text-sky-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 whitespace-nowrap"
              >
                {language === 'hi' ? 'विषय' : 'Subjects'}
              </button>
            )}
          </div>

          <div className="space-y-1.5 max-h-[500px] overflow-y-auto">
            {sortedNotes.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => setSelectedId(n.id)}
                className={`w-full text-left p-3 rounded-lg border transition-colors space-y-1 ${
                  selectedId === n.id
                    ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                    : 'border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">{n.title}</span>
                  {n.pinned && <Pin className="w-3 h-3 text-blue-600 shrink-0" />}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {n.subject || 'General'}
                  {n.chapter ? ` · ${n.chapter}` : ''}
                  {n.tags.length ? ` · ${n.tags.join(', ')}` : ''}
                </p>
              </button>
            ))}
            {sortedNotes.length === 0 && (
              <p className="text-xs text-slate-400 py-8 text-center">No matching notes. Create one to begin.</p>
            )}
          </div>
        </div>

        {/* Right Rich-Text Editor */}
        <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          {!activeNote ? (
            <div className="py-20 text-center space-y-3">
              <p className="text-sm text-slate-500 dark:text-slate-400">Select a note or create a new study note.</p>
              <button
                type="button"
                onClick={() => void handleNewNote()}
                className="px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-medium"
              >
                Create First Note
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 no-print">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {saveState === 'saving' ? 'Saving...' : saveState === 'dirty' ? 'Unsaved changes' : 'All changes saved'}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPinned((p) => !p);
                      dirtyRef.current = true;
                      setSaveState('dirty');
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs ${
                      pinned
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-sky-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Pin className="w-3.5 h-3.5" />
                    {pinned ? 'Pinned' : 'Pin'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void persistCurrentNote()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => exportNoteToPdf(activeNote)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {t(language, 'exportPdf')}
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void deleteStudyNote(uid, activeNote.id);
                      setSelectedId('');
                    }}
                    aria-label="Delete note"
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <input
                type="text"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  dirtyRef.current = true;
                  setSaveState('dirty');
                }}
                placeholder="Note title"
                className="w-full text-xl font-semibold text-slate-900 dark:text-slate-100 bg-transparent border-b border-slate-200 dark:border-slate-800 pb-2 focus:outline-none focus:border-blue-600"
              />

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 no-print">
                <select
                  value={subject}
                  onChange={(e) => {
                    setSubject(e.target.value);
                    dirtyRef.current = true;
                    setSaveState('dirty');
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  {(profile.subjects.length ? profile.subjects : ['General']).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={chapter}
                  onChange={(e) => {
                    setChapter(e.target.value);
                    dirtyRef.current = true;
                    setSaveState('dirty');
                  }}
                  placeholder="Chapter"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="text"
                  value={tagsInput}
                  onChange={(e) => {
                    setTagsInput(e.target.value);
                    dirtyRef.current = true;
                    setSaveState('dirty');
                  }}
                  placeholder="Tags (comma separated)"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <select
                  value={linkedDocId}
                  onChange={(e) => {
                    setLinkedDocId(e.target.value);
                    dirtyRef.current = true;
                    setSaveState('dirty');
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="">Link PDF (optional)</option>
                  {documents.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))}
                </select>
              </div>

              {/* Formatting toolbar */}
              <div className="flex items-center gap-1 border border-slate-200 dark:border-slate-800 rounded-lg p-1.5 bg-slate-50 dark:bg-slate-950 no-print">
                <button
                  type="button"
                  onClick={() => applyFormat('bold')}
                  aria-label="Bold"
                  className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"
                >
                  <Bold className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => applyFormat('italic')}
                  aria-label="Italic"
                  className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"
                >
                  <Italic className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => applyFormat('insertUnorderedList')}
                  aria-label="Bullet list"
                  className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800"
                >
                  <List className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => applyFormat('formatBlock', 'H3')}
                  className="px-2 py-1 rounded text-xs font-semibold hover:bg-slate-200 dark:hover:bg-slate-800"
                >
                  Heading
                </button>
              </div>

              <div
                ref={editorRef}
                contentEditable
                suppressContentEditableWarning
                onInput={() => {
                  dirtyRef.current = true;
                  setSaveState('dirty');
                }}
                className="min-h-[340px] rounded-lg border border-slate-200 dark:border-slate-800 p-4 text-sm text-slate-800 dark:text-slate-200 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-600 prose dark:prose-invert max-w-none"
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
};
