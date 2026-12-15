import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  HelpCircle,
  Layers,
  MessageSquare,
  Search,
  Send,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { t } from '../i18n/translations';
import { analyzePdfWithAi, runPageOcr, streamAskPdfWithAi, type AiStatusResponse } from '../services/aiClient';
import {
  deleteStudyDocument,
  loadDocumentPages,
  saveRevisionItem,
  saveStudyDocumentWithPages,
  updateStudyDocumentSummary,
} from '../services/firestoreData';
import { exportSummaryToPdf } from '../services/pdfExport';
import { parsePdfFile, renderPdfPageToBase64, renderPdfPageToCanvas } from '../services/pdfParser';
import type { DocumentPage, LanguageCode, StudyDocument, UserProfile } from '../types/studymind';

interface PdfAssistantViewProps {
  uid: string;
  profile: UserProfile;
  language: LanguageCode;
  documents: StudyDocument[];
  aiStatus: AiStatusResponse | null;
  onManageSubjects?: () => void;
}

interface PdfQaMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  citedPages: number[];
  streaming?: boolean;
}

export const PdfAssistantView: React.FC<PdfAssistantViewProps> = ({
  uid,
  profile,
  language,
  documents,
  aiStatus,
  onManageSubjects,
}) => {
  const [selectedDocId, setSelectedDocId] = useState<string>('');
  const [pages, setPages] = useState<DocumentPage[]>([]);
  const [loadingPages, setLoadingPages] = useState(false);

  // Local File map & instant page cache so freshly uploaded PDFs work immediately
  const localFileMapRef = useRef<Map<string, File>>(new Map());
  const pagesCacheRef = useRef<Map<string, DocumentPage[]>>(new Map());
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const qaEndRef = useRef<HTMLDivElement | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [canvasError, setCanvasError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');

  // Upload state
  const [uploadSubject, setUploadSubject] = useState(profile.subjects[0] || 'General');
  const [uploadChapter, setUploadChapter] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState('');
  const [uploadNotice, setUploadNotice] = useState('');

  // AI Studio state
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState('');
  const [question, setQuestion] = useState('');
  const [askScope, setAskScope] = useState<'all' | 'page'>('all');
  const [qaThread, setQaThread] = useState<PdfQaMessage[]>([]);
  const [selectedParagraph, setSelectedParagraph] = useState('');
  const [aiAnswer, setAiAnswer] = useState<{
    documentAnswer?: string;
    generalKnowledge?: string;
    keyPoints?: string[];
    citedPages?: number[];
    foundInDocument?: boolean;
  } | null>(null);
  const [flashcards, setFlashcards] = useState<Array<{ topic: string; front: string; back: string; pageRef: string }>>([]);
  const [practiceQs, setPracticeQs] = useState<Array<{ question: string; hint: string; answer: string; pageRef: string }>>([]);
  const [revealedAnswers, setRevealedAnswers] = useState<Record<number, boolean>>({});
  const [savedFlashcardMsg, setSavedFlashcardMsg] = useState('');

  useEffect(() => {
    if (profile.subjects.length > 0 && !profile.subjects.includes(uploadSubject)) {
      setUploadSubject(profile.subjects[0]);
    }
  }, [profile.subjects]);

  const selectedDoc = useMemo(
    () => documents.find((d) => d.id === selectedDocId) || documents[0] || null,
    [documents, selectedDocId],
  );

  useEffect(() => {
    if (!selectedDoc) {
      setPages([]);
      setQaThread([]);
      return;
    }
    setCurrentPage(1);
    setQaThread([]);
    setFlashcards([]);
    setPracticeQs([]);
    setAiError('');
    setAiAnswer(
      selectedDoc.summary
        ? {
            documentAnswer: selectedDoc.summary,
            generalKnowledge: '',
            keyPoints: selectedDoc.keyPoints,
            citedPages: [],
            foundInDocument: true,
          }
        : null,
    );
    const cached = pagesCacheRef.current.get(selectedDoc.id);
    if (cached && cached.length > 0) {
      setPages(cached);
      setLoadingPages(false);
      return;
    }
    setLoadingPages(true);
    loadDocumentPages(uid, selectedDoc.id)
      .then((loaded) => {
        if (loaded.length > 0) {
          pagesCacheRef.current.set(selectedDoc.id, loaded);
        }
        setPages(loaded);
      })
      .catch((err) => setAiError(err instanceof Error ? err.message : 'Failed to load document pages.'))
      .finally(() => setLoadingPages(false));
  }, [uid, selectedDoc?.id]);

  // Render canvas preview when local File or downloadUrl exists
  useEffect(() => {
    if (!selectedDoc || !canvasRef.current) return;
    const localFile = localFileMapRef.current.get(selectedDoc.id);
    const source = localFile || selectedDoc.downloadUrl;
    if (!source) {
      setCanvasError('Extracted text preview is active (remote binary preview unavailable offline or without Storage CORS).');
      return;
    }
    setCanvasError('');
    renderPdfPageToCanvas(source, currentPage, canvasRef.current, 1.2).catch(() => {
      setCanvasError('Showing extracted searchable text for this page.');
    });
  }, [selectedDoc, currentPage]);

  useEffect(() => {
    qaEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [qaThread.length, qaThread[qaThread.length - 1]?.text.length]);

  const ocrDocumentPagesOnDemand = async (
    docItem: StudyDocument,
    existingPages: DocumentPage[],
    focusPg: number,
  ): Promise<DocumentPage[]> => {
    const source = localFileMapRef.current.get(docItem.id) || docItem.downloadUrl;
    if (!source || !aiStatus?.configured) return existingPages;

    const total = Math.max(1, docItem.pageCount || existingPages.length || 1);
    const targetNums = Array.from(
      new Set([focusPg, 1, 2, 3, Math.min(total, focusPg + 1)].filter((n) => n >= 1 && n <= total)),
    ).slice(0, 5);

    const updatedMap = new Map<number, DocumentPage>();
    for (const p of existingPages) updatedMap.set(p.pageNumber, p);

    for (const pgNum of targetNums) {
      const existing = updatedMap.get(pgNum);
      if (existing && existing.text.trim().length >= 25) continue;
      try {
        const b64 = await renderPdfPageToBase64(source, pgNum);
        if (!b64) continue;
        const ocrRes = await runPageOcr(b64, pgNum);
        const extracted = (ocrRes.text || '').trim();
        if (extracted) {
          updatedMap.set(pgNum, {
            id: existing?.id || `page_${pgNum}`,
            ownerId: uid,
            documentId: docItem.id,
            pageNumber: pgNum,
            text: extracted,
          });
        }
      } catch {
        // Continue trying remaining pages
      }
    }

    const merged = Array.from(updatedMap.values()).sort((a, b) => a.pageNumber - b.pageNumber);
    if (merged.length > 0) {
      pagesCacheRef.current.set(docItem.id, merged);
      setPages(merged);
    }
    return merged;
  };

  const ensurePagesLoaded = async (): Promise<DocumentPage[]> => {
    if (!selectedDoc) return [];
    let active: DocumentPage[] = pages;
    if (active.length === 0) {
      const cached = pagesCacheRef.current.get(selectedDoc.id);
      if (cached && cached.length > 0) {
        active = cached;
        setPages(cached);
      } else {
        const loaded = await loadDocumentPages(uid, selectedDoc.id);
        active = loaded;
        if (loaded.length > 0) {
          pagesCacheRef.current.set(selectedDoc.id, loaded);
        }
        setPages(loaded);
      }
    }

    const hasReadableText = active.some((p) => p.text.trim().length > 0);
    if (!hasReadableText) {
      active = await ocrDocumentPagesOnDemand(selectedDoc, active, currentPage);
    }
    return active;
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setUploadNotice('Please select a valid PDF file.');
      return;
    }
    setUploading(true);
    setUploadNotice('');
    setAiError('');
    setUploadProgress('Parsing PDF pages...');
    try {
      const parsed = await parsePdfFile(file, (curr, total) => {
        setUploadProgress(`Extracting page ${curr} of ${total}...`);
      });

      let ocrUsed = false;
      const finalPages = [...parsed.pages];

      if (parsed.isLikelyScanned || finalPages.some((p) => p.text.trim().length < 20)) {
        if (aiStatus?.configured) {
          const pagesToScan = finalPages.filter((p) => p.text.trim().length < 20).slice(0, 10);
          for (let i = 0; i < pagesToScan.length; i++) {
            const target = pagesToScan[i];
            setUploadProgress(`AI Vision reading page ${target.pageNumber} (${i + 1}/${pagesToScan.length})...`);
            try {
              const b64 = await renderPdfPageToBase64(file, target.pageNumber);
              if (b64) {
                const ocrRes = await runPageOcr(b64, target.pageNumber);
                if (ocrRes.text?.trim()) {
                  const idx = finalPages.findIndex((p) => p.pageNumber === target.pageNumber);
                  if (idx >= 0) {
                    finalPages[idx] = { ...finalPages[idx], text: ocrRes.text.trim() };
                    ocrUsed = true;
                  }
                }
              }
            } catch {
              // Keep embedded text if a single page OCR fails
            }
          }
        } else if (parsed.isLikelyScanned) {
          setUploadNotice(
            'This PDF appears to be scanned (image-only) and AI OCR is currently unavailable.',
          );
        }
      }

      setUploadProgress('Indexing searchable pages...');
      let storageStatus = 'uploaded' as 'uploaded' | 'local_fallback';
      const created = await saveStudyDocumentWithPages({
        uid,
        file,
        title: file.name.replace(/\.pdf$/i, ''),
        subject: uploadSubject,
        chapter: uploadChapter.trim(),
        pages: finalPages,
        ocrUsed,
        onStorageAttempt: (status) => {
          storageStatus = status;
        },
      });
      const cachedDocs: DocumentPage[] = finalPages.map((p) => ({
        id: `page_${p.pageNumber}`,
        ownerId: uid,
        documentId: created.id,
        pageNumber: p.pageNumber,
        text: p.text,
      }));
      localFileMapRef.current.set(created.id, file);
      pagesCacheRef.current.set(created.id, cachedDocs);
      setPages(cachedDocs);
      setSelectedDocId(created.id);
      if (storageStatus === 'local_fallback' && !parsed.isLikelyScanned) {
        setUploadNotice(
          'Searchable text indexed immediately. Ready for instant AI Q&A in English and Hindi.',
        );
      } else if (ocrUsed) {
        setUploadNotice('AI Vision successfully read your scanned PDF pages. Ready for Q&A!');
      }
      setUploadChapter('');
    } catch (err) {
      setUploadNotice(err instanceof Error ? err.message : 'PDF upload failed.');
    } finally {
      setUploading(false);
      setUploadProgress('');
      e.target.value = '';
    }
  };

  const handleAskStream = async (overrideQuestion?: string) => {
    const qText = (overrideQuestion ?? question).trim();
    if (!selectedDoc || !qText) return;
    if (!aiStatus?.configured) {
      setAiError(t(language, 'aiNotConfigured'));
      return;
    }

    setAiBusy(true);
    setAiError('');
    if (!overrideQuestion) setQuestion('');

    const userMsgId = `u_${Date.now()}`;
    const assistantMsgId = `a_${Date.now() + 1}`;
    const historySnapshot = qaThread.map((m) => ({ role: m.role, content: m.text }));

    setQaThread((prev) => [
      ...prev,
      { id: userMsgId, role: 'user', text: qText, citedPages: [] },
      { id: assistantMsgId, role: 'assistant', text: '', citedPages: [], streaming: true },
    ]);

    try {
      const activePages = await ensurePagesLoaded();
      const targetPages =
        askScope === 'page'
          ? activePages.filter((p) => p.pageNumber === currentPage)
          : activePages;

      const pageInputs = (targetPages.length > 0 ? targetPages : activePages).map((p) => ({
        pageNumber: p.pageNumber,
        text: p.text,
      }));

      await streamAskPdfWithAi(
        {
          documentTitle: selectedDoc.title,
          subject: selectedDoc.subject || 'General',
          language,
          pages: pageInputs,
          question: qText,
          focusPage: currentPage,
          history: historySnapshot,
        },
        {
          onDelta: (chunk) => {
            setQaThread((prev) =>
              prev.map((m) => (m.id === assistantMsgId ? { ...m, text: m.text + chunk } : m)),
            );
          },
          onDone: ({ citedPages }) => {
            setQaThread((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, citedPages, streaming: false } : m,
              ),
            );
          },
        },
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI question failed.';
      setAiError(msg);
      setQaThread((prev) => prev.filter((m) => m.id !== assistantMsgId));
    } finally {
      setAiBusy(false);
    }
  };

  const runAiAction = async (
    action: 'summarize' | 'explain' | 'keypoints' | 'flashcards' | 'questions' | 'last_minute',
  ) => {
    if (!selectedDoc) return;
    if (!aiStatus?.configured) {
      setAiError(t(language, 'aiNotConfigured'));
      return;
    }
    setAiBusy(true);
    setAiError('');
    setSavedFlashcardMsg('');
    try {
      const activePages = await ensurePagesLoaded();
      const pageInputs = activePages.map((p) => ({ pageNumber: p.pageNumber, text: p.text }));
      const res = await analyzePdfWithAi({
        action,
        documentTitle: selectedDoc.title,
        subject: selectedDoc.subject || 'General',
        language,
        pages: pageInputs,
        selectionText: action === 'explain' ? selectedParagraph : undefined,
        focusPage: currentPage,
      });

      if (action === 'flashcards') {
        setFlashcards(res.flashcards || []);
      } else if (action === 'questions') {
        setPracticeQs(res.questions || []);
        setRevealedAnswers({});
      } else {
        setAiAnswer(res);
        if (action === 'summarize' && res.documentAnswer) {
          await updateStudyDocumentSummary(uid, selectedDoc.id, res.documentAnswer, res.keyPoints || []);
        }
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI analysis failed.');
    } finally {
      setAiBusy(false);
    }
  };

  const handleSaveFlashcardsToRevision = async () => {
    if (!selectedDoc || flashcards.length === 0) return;
    const nowIso = new Date().toISOString();
    for (const fc of flashcards) {
      await saveRevisionItem(uid, {
        topic: fc.topic || selectedDoc.title,
        subject: selectedDoc.subject || 'General',
        chapter: selectedDoc.chapter || '',
        front: fc.front,
        back: `${fc.back}${fc.pageRef ? ` (${fc.pageRef})` : ''}`,
        status: 'learning',
        intervalDays: 1,
        customIntervalDays: 0,
        repetitions: 0,
        easeFactor: 2.5,
        nextReviewAt: nowIso,
        lastReviewedAt: '',
        reviewCount: 0,
        linkedDocumentId: selectedDoc.id,
      });
    }
    setSavedFlashcardMsg(`Saved ${flashcards.length} flashcards to your Smart Revision queue.`);
  };

  const searchMatches = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return [];
    return pages.filter((p) => p.text.toLowerCase().includes(q));
  }, [pages, searchTerm]);

  const currentPageText = pages.find((p) => p.pageNumber === currentPage)?.text || '';

  const quickPrompts = [
    {
      label: language === 'hi' ? 'Chapter 1 समझाएं' : 'Explain Chapter 1',
      prompt: 'Explain Chapter 1 clearly with main concepts and key points.',
    },
    {
      label: 'हिन्दी में समझाएं (Hindi)',
      prompt: `Explain page ${currentPage} and the main topic in simple Hindi (हिन्दी में आसान भाषा में समझाएं).`,
    },
    {
      label: language === 'hi' ? `Page ${currentPage} समझाएं` : `Explain Page ${currentPage}`,
      prompt: `Explain Page ${currentPage} step by step in simple language.`,
    },
    {
      label: language === 'hi' ? 'मुख्य परीक्षा बिंदु' : 'Exam Highlights',
      prompt: 'Give me the most important exam-ready points and definitions from this document.',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Top Upload & Library Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">AI PDF Study Assistant</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Fast streaming Q&A · Understands English, Hindi & Hinglish · Verified page citations
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={uploadSubject}
              onChange={(e) => setUploadSubject(e.target.value)}
              aria-label="Document subject"
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100"
            >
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
                className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-blue-700 dark:text-sky-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 whitespace-nowrap"
              >
                {language === 'hi' ? 'विषय संपादित करें' : 'Edit Subjects'}
              </button>
            )}
            <input
              type="text"
              value={uploadChapter}
              onChange={(e) => setUploadChapter(e.target.value)}
              placeholder="Chapter (optional)"
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100 w-36"
            />
            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 cursor-pointer whitespace-nowrap">
              <Upload className="w-3.5 h-3.5" />
              {uploading ? 'Processing...' : t(language, 'uploadPdf')}
              <input type="file" accept="application/pdf" className="hidden" disabled={uploading} onChange={handleFileUpload} />
            </label>
          </div>
        </div>

        {uploadProgress && <p className="text-xs text-blue-700 dark:text-sky-400">{uploadProgress}</p>}
        {uploadNotice && (
          <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 p-3 text-xs text-amber-800 dark:text-amber-200">
            {uploadNotice}
          </div>
        )}
      </div>

      {documents.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center space-y-3">
          <FileText className="w-8 h-8 text-slate-400 mx-auto" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">No PDF study materials yet</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Upload a textbook chapter, lecture slide deck, or research paper PDF to extract searchable pages, get instant Hindi or English explanations with page citations, and generate flashcards.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Document List + Page Reader */}
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Your Private PDFs ({documents.length})</h2>
                {selectedDoc && (
                  <button
                    type="button"
                    onClick={() => void deleteStudyDocument(uid, selectedDoc)}
                    className="inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {documents.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setSelectedDocId(d.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors text-left ${
                      selectedDoc?.id === d.id
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-sky-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {d.title} · {d.pageCount}p
                  </button>
                ))}
              </div>
            </div>

            {selectedDoc && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedDoc.subject || 'General'}
                    {selectedDoc.chapter ? ` · ${selectedDoc.chapter}` : ''} · {selectedDoc.pageCount} pages
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={currentPage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="text-xs font-mono tabular-nums">
                      Page {currentPage} / {Math.max(1, selectedDoc.pageCount)}
                    </span>
                    <button
                      type="button"
                      disabled={currentPage >= selectedDoc.pageCount}
                      onClick={() => setCurrentPage((p) => Math.min(selectedDoc.pageCount, p + 1))}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Search inside PDF */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Search extracted text across pages..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  />
                </div>
                {searchMatches.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    <span className="text-slate-500">Matches on:</span>
                    {searchMatches.slice(0, 8).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setCurrentPage(m.pageNumber)}
                        className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-sky-300 font-mono"
                      >
                        Page {m.pageNumber}
                      </button>
                    ))}
                  </div>
                )}

                {!canvasError && (
                  <div className="overflow-auto max-h-72 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 flex justify-center p-2">
                    <canvas ref={canvasRef} className="max-w-full h-auto" />
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Extracted Page Text (Page {currentPage})</span>
                    <div className="flex items-center gap-2">
                      {!currentPageText &&
                        aiStatus?.configured &&
                        (localFileMapRef.current.get(selectedDoc.id) || selectedDoc.downloadUrl) && (
                          <button
                            type="button"
                            disabled={aiBusy || loadingPages}
                            onClick={() => {
                              setAiBusy(true);
                              setAiError('');
                              void ocrDocumentPagesOnDemand(selectedDoc, pages, currentPage)
                                .catch((err) => setAiError(err instanceof Error ? err.message : 'Vision scan failed.'))
                                .finally(() => setAiBusy(false));
                            }}
                            className="text-[11px] font-medium text-blue-700 dark:text-sky-400 hover:underline disabled:opacity-50"
                          >
                            AI Read Page
                          </button>
                        )}
                      {loadingPages && <span>Loading pages...</span>}
                    </div>
                  </div>
                  <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {currentPageText || 'No text extracted on this page.'}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right: Fast Streaming AI Q&A & Document Studio */}
          <div className="lg:col-span-7 space-y-4">
            {/* Live Streaming Q&A Assistant */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-blue-600 dark:text-sky-400" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Ask Anything About This PDF (EN / हिन्दी / Hinglish)
                  </h2>
                </div>
                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setAskScope('all')}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap ${
                      askScope === 'all'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Entire PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => setAskScope('page')}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap ${
                      askScope === 'page'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Page {currentPage} Only
                  </button>
                </div>
              </div>

              {/* 1-Click Quick Bilingual Prompts */}
              <div className="flex flex-wrap gap-1.5">
                {quickPrompts.map((qp) => (
                  <button
                    key={qp.label}
                    type="button"
                    disabled={aiBusy}
                    onClick={() => void handleAskStream(qp.prompt)}
                    className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    {qp.label}
                  </button>
                ))}
              </div>

              {/* Streaming Q&A Thread */}
              {qaThread.length > 0 && (
                <div className="max-h-96 overflow-y-auto space-y-3 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
                  {qaThread.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed space-y-2 ${
                          msg.role === 'user'
                            ? 'bg-blue-700 text-white'
                            : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <p className="whitespace-pre-wrap">
                          {msg.text || (msg.streaming ? 'Reading PDF and preparing explanation...' : '')}
                        </p>
                        {msg.role === 'assistant' && msg.citedPages.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800">
                            <span className="text-[11px] text-slate-500">Pages:</span>
                            {msg.citedPages.map((pg) => (
                              <button
                                key={pg}
                                type="button"
                                onClick={() => setCurrentPage(pg)}
                                className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-sky-300 font-mono text-[11px]"
                              >
                                Page {pg}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                  <div ref={qaEndRef} />
                </div>
              )}

              {/* Ask Input */}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && question.trim() && !aiBusy) {
                      void handleAskStream();
                    }
                  }}
                  placeholder={
                    language === 'hi'
                      ? 'जैसे: "Chapter 1 हिन्दी में समझाएं" या "ise explain karo"...'
                      : 'Ask anything (e.g. "Explain Chapter 1 in Hindi", "ise explain karo", "Summarize page 3")...'
                  }
                  className="flex-1 px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <button
                  type="button"
                  disabled={aiBusy || !question.trim()}
                  onClick={() => void handleAskStream()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  {aiBusy ? 'Responding...' : 'Ask AI'}
                </button>
              </div>
            </div>

            {/* Structured Study Tools */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">One-Click Study Generators</h2>
                {aiStatus && (
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {aiStatus.configured ? `${aiStatus.model} · Fast Mode` : 'AI Not Configured'}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={aiBusy || loadingPages}
                  onClick={() => void runAiAction('summarize')}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium disabled:opacity-50"
                >
                  {t(language, 'summarizeChapter')}
                </button>
                <button
                  type="button"
                  disabled={aiBusy || loadingPages}
                  onClick={() => void runAiAction('keypoints')}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  {t(language, 'extractKeyPoints')}
                </button>
                <button
                  type="button"
                  disabled={aiBusy || loadingPages}
                  onClick={() => void runAiAction('flashcards')}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  {t(language, 'createFlashcards')}
                </button>
                <button
                  type="button"
                  disabled={aiBusy || loadingPages}
                  onClick={() => void runAiAction('questions')}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  {t(language, 'practiceQuestions')}
                </button>
                <button
                  type="button"
                  disabled={aiBusy || loadingPages}
                  onClick={() => void runAiAction('last_minute')}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  {t(language, 'lastMinuteSheet')}
                </button>
              </div>

              {/* Explain difficult paragraph */}
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <textarea
                  rows={2}
                  value={selectedParagraph}
                  onChange={(e) => setSelectedParagraph(e.target.value)}
                  placeholder="Paste any difficult paragraph here to explain it in simple words..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
                <button
                  type="button"
                  disabled={aiBusy || !selectedParagraph.trim()}
                  onClick={() => void runAiAction('explain')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  {t(language, 'explainParagraph')}
                </button>
              </div>

              {aiError && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/60 p-3 text-xs text-red-700 dark:text-red-200">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{aiError}</span>
                </div>
              )}
            </div>

            {/* Grounded Summary / Key Points Card */}
            {aiAnswer && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 dark:text-sky-400">
                    <BookOpen className="w-4 h-4" />
                    <span>{aiAnswer.foundInDocument === false ? 'Document Check' : 'Grounded in Uploaded PDF'}</span>
                  </div>
                  {selectedDoc && aiAnswer.documentAnswer && (
                    <button
                      type="button"
                      onClick={() =>
                        exportSummaryToPdf(
                          selectedDoc.title,
                          selectedDoc.subject,
                          aiAnswer.documentAnswer || '',
                          aiAnswer.keyPoints || [],
                        )
                      }
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {t(language, 'exportPdf')}
                    </button>
                  )}
                </div>

                {aiAnswer.documentAnswer && (
                  <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                    {aiAnswer.documentAnswer}
                  </p>
                )}

                {aiAnswer.citedPages && aiAnswer.citedPages.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-slate-500">Referenced Pages:</span>
                    {aiAnswer.citedPages.map((pg) => (
                      <button
                        key={pg}
                        type="button"
                        onClick={() => setCurrentPage(pg)}
                        className="px-2 py-0.5 rounded border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-sky-300 font-mono"
                      >
                        Page {pg}
                      </button>
                    ))}
                  </div>
                )}

                {aiAnswer.keyPoints && aiAnswer.keyPoints.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">Key Points</h3>
                    <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300 list-disc pl-4">
                      {aiAnswer.keyPoints.map((kp, i) => (
                        <li key={i}>{kp}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {aiAnswer.generalKnowledge && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
                      <Sparkles className="w-3.5 h-3.5 text-slate-400" />
                      <span>General AI Knowledge (Outside PDF)</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed whitespace-pre-wrap">
                      {aiAnswer.generalKnowledge}
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Generated Flashcards */}
            {flashcards.length > 0 && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <Layers className="w-4 h-4 text-blue-600 dark:text-sky-400" />
                    <span>Generated Flashcards ({flashcards.length})</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSaveFlashcardsToRevision()}
                    className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-medium hover:bg-emerald-800"
                  >
                    Save All to Revision Queue
                  </button>
                </div>
                {savedFlashcardMsg && <p className="text-xs text-emerald-700 dark:text-emerald-400">{savedFlashcardMsg}</p>}
                <div className="space-y-3 max-h-80 overflow-y-auto">
                  {flashcards.map((fc, i) => (
                    <div key={i} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">{fc.front}</p>
                      <p className="text-xs text-slate-600 dark:text-slate-300">{fc.back}</p>
                      <p className="text-[11px] text-slate-400">{fc.topic} · {fc.pageRef}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Generated Practice Questions */}
            {practiceQs.length > 0 && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Practice Questions ({practiceQs.length})
                </h3>
                <div className="space-y-3">
                  {practiceQs.map((pq, i) => (
                    <div key={i} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                        {i + 1}. {pq.question}
                      </p>
                      <p className="text-xs text-slate-500">Hint: {pq.hint} · {pq.pageRef}</p>
                      <button
                        type="button"
                        onClick={() => setRevealedAnswers((prev) => ({ ...prev, [i]: !prev[i] }))}
                        className="text-xs font-medium text-blue-700 dark:text-sky-400 hover:underline"
                      >
                        {revealedAnswers[i] ? 'Hide Answer' : 'Show Answer'}
                      </button>
                      {revealedAnswers[i] && (
                        <p className="text-xs text-emerald-700 dark:text-emerald-300 pt-1">{pq.answer}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
