import React, { useState } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { renameSubjectAcrossUserData, saveUserSubjects } from '../services/firestoreData';
import type { LanguageCode } from '../types/studymind';

interface SubjectManagerProps {
  uid: string;
  subjects: string[];
  language: LanguageCode;
  title?: string;
}

export const SubjectManager: React.FC<SubjectManagerProps> = ({
  uid,
  subjects,
  language,
  title,
}) => {
  const [newSubject, setNewSubject] = useState('');
  const [editingSubject, setEditingSubject] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const handleAdd = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const clean = newSubject.trim().slice(0, 60);
    if (!clean) return;
    if (subjects.some((s) => s.toLowerCase() === clean.toLowerCase())) {
      setError(language === 'hi' ? 'यह विषय पहले से मौजूद है।' : 'This subject already exists.');
      return;
    }
    if (subjects.length >= 20) {
      setError(language === 'hi' ? 'अधिकतम 20 विषय जोड़ सकते हैं।' : 'Maximum of 20 subjects reached.');
      return;
    }
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await saveUserSubjects(uid, [...subjects, clean]);
      setNewSubject('');
      setStatus(language === 'hi' ? `"${clean}" जोड़ा गया।` : `Added "${clean}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add subject.');
    } finally {
      setBusy(false);
    }
  };

  const handleStartEdit = (subj: string) => {
    setEditingSubject(subj);
    setEditValue(subj);
    setConfirmDelete(null);
    setError('');
    setStatus('');
  };

  const handleSaveEdit = async (oldName: string) => {
    const cleanNew = editValue.trim().slice(0, 60);
    if (!cleanNew) return;
    if (
      cleanNew.toLowerCase() !== oldName.toLowerCase() &&
      subjects.some((s) => s.toLowerCase() === cleanNew.toLowerCase())
    ) {
      setError(language === 'hi' ? 'यह नाम पहले से मौजूद है।' : 'Another subject already uses this name.');
      return;
    }
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await renameSubjectAcrossUserData(uid, oldName, cleanNew, subjects);
      setEditingSubject(null);
      setStatus(
        language === 'hi'
          ? `"${oldName}" का नाम बदलकर "${cleanNew}" किया गया।`
          : `Renamed "${oldName}" to "${cleanNew}".`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rename subject.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (subj: string) => {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const next = subjects.filter((s) => s !== subj);
      await saveUserSubjects(uid, next);
      setConfirmDelete(null);
      setStatus(language === 'hi' ? `"${subj}" हटाया गया।` : `Deleted "${subj}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete subject.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {title && (
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">{title}</h3>
          <span className="text-[11px] text-slate-400 tabular-nums">{subjects.length} / 20</span>
        </div>
      )}

      {/* Add new subject */}
      <div className="flex gap-2">
        <input
          type="text"
          value={newSubject}
          onChange={(e) => setNewSubject(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void handleAdd();
            }
          }}
          placeholder={language === 'hi' ? 'नया विषय जोड़ें (जैसे: Chemistry)...' : 'Add a new subject (e.g. Chemistry)...'}
          className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100"
        />
        <button
          type="button"
          disabled={busy || !newSubject.trim()}
          onClick={() => void handleAdd()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          {language === 'hi' ? 'जोड़ें' : 'Add Subject'}
        </button>
      </div>

      {/* Existing subjects list with Edit & Delete */}
      {subjects.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
          {language === 'hi' ? 'अभी कोई विषय नहीं है। ऊपर से नया विषय जोड़ें।' : 'No subjects added yet. Add one above.'}
        </p>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50">
          {subjects.map((subj) => {
            const isEditing = editingSubject === subj;
            const isDeleting = confirmDelete === subj;
            return (
              <div key={subj} className="flex items-center justify-between gap-2 px-3 py-2">
                {isEditing ? (
                  <div className="flex items-center gap-2 flex-1">
                    <input
                      type="text"
                      value={editValue}
                      onChange={(e) => setEditValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleSaveEdit(subj);
                        } else if (e.key === 'Escape') {
                          setEditingSubject(null);
                        }
                      }}
                      autoFocus
                      className="flex-1 px-2.5 py-1 rounded border border-blue-500 bg-white dark:bg-slate-900 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy || !editValue.trim()}
                      onClick={() => void handleSaveEdit(subj)}
                      aria-label="Save subject name"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-700 text-white text-[11px] font-medium hover:bg-emerald-800 disabled:opacity-50"
                    >
                      <Check className="w-3 h-3" />
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingSubject(null)}
                      aria-label="Cancel edit"
                      className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">{subj}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isDeleting ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDelete(subj)}
                            className="px-2 py-1 rounded bg-red-600 text-white text-[11px] font-medium hover:bg-red-700"
                          >
                            {language === 'hi' ? 'हटाएं' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(null)}
                            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleStartEdit(subj)}
                            aria-label={`Edit ${subj}`}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setConfirmDelete(subj);
                              setEditingSubject(null);
                            }}
                            aria-label={`Delete ${subj}`}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-red-200 dark:border-red-900/60 text-[11px] text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete
                          </button>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {status && <p className="text-xs text-emerald-700 dark:text-emerald-400">{status}</p>}
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
};
