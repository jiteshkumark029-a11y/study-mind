/**
 * Phase 0: Security Rules Verification Suite for StudyMind ("Dirty Dozen" Attack Payloads).
 * Intended to run against the Firebase Emulator Suite (@firebase/rules-unit-testing).
 */
export interface DirtyDozenCase {
  id: string;
  description: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: { uid: string; email?: string; email_verified?: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 'DD-01',
    description: 'Cross-tenant list on another student notes collection',
    path: '/users/studentA/notes',
    operation: 'list',
    auth: { uid: 'studentB', email: 'b@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    description: 'Unverified email write to student notes',
    path: '/users/studentA/notes/note1',
    operation: 'create',
    auth: { uid: 'studentA', email: 'a@example.com', email_verified: false },
    payload: { ownerId: 'studentA', title: 'Test' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    description: 'Identity spoofing via mismatched ownerId on create',
    path: '/users/studentA/notes/note1',
    operation: 'create',
    auth: { uid: 'studentA', email: 'a@example.com', email_verified: true },
    payload: { ownerId: 'studentB', title: 'Spoofed' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    description: 'Shadow field injection (isAdmin: true) on user profile',
    path: '/users/studentA',
    operation: 'create',
    auth: { uid: 'studentA', email: 'a@example.com', email_verified: true },
    payload: { uid: 'studentA', email: 'a@example.com', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    description: 'Path variable poisoning with invalid characters',
    path: '/users/studentA/notes/bad!id@path',
    operation: 'create',
    auth: { uid: 'studentA', email: 'a@example.com', email_verified: true },
    payload: { ownerId: 'studentA', title: 'Bad ID' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    description: 'Forged createdAt timestamp not equal to request.time',
    path: '/users/studentA/studySessions/s1',
    operation: 'create',
    auth: { uid: 'studentA', email: 'a@example.com', email_verified: true },
    payload: {
      ownerId: 'studentA',
      subject: 'Physics',
      topic: 'Optics',
      durationMinutes: 25,
      mode: 'pomodoro',
      sessionDate: '2026-12-15',
      completed: true,
      createdAt: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    description: 'Orphaned PDF page write under nonexistent parent document',
    path: '/users/studentA/documents/nonexistentDoc/pages/page_1',
    operation: 'create',
    auth: { uid: 'studentA', email: 'a@example.com', email_verified: true },
    payload: {
      ownerId: 'studentA',
      documentId: 'nonexistentDoc',
      pageNumber: 1,
      text: 'Orphaned content',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    description: 'Terminal state tampering: updating completed quiz score',
    path: '/users/studentA/quizzes/quiz1',
    operation: 'update',
    auth: { uid: 'studentA', email: 'a@example.com', email_verified: true },
    payload: { score: 100, status: 'completed' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    description: 'Non-admin modifying global branding attribution',
    path: '/branding/global',
    operation: 'update',
    auth: { uid: 'studentB', email: 'b@example.com', email_verified: true },
    payload: { creatorAttribution: 'Someone Else' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    description: 'Admin email spoofing with email_verified=false',
    path: '/branding/global',
    operation: 'update',
    auth: { uid: 'attacker', email: 'jiteshkumark029@gmail.com', email_verified: false },
    payload: { appName: 'Hijacked' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    description: 'Client attempt to self-assign admin document',
    path: '/admins/studentB',
    operation: 'create',
    auth: { uid: 'studentB', email: 'b@example.com', email_verified: true },
    payload: { uid: 'studentB', email: 'b@example.com', role: 'owner' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    description: 'Resource exhaustion via oversized tags list (>10 items)',
    path: '/users/studentA/notes/note1',
    operation: 'update',
    auth: { uid: 'studentA', email: 'a@example.com', email_verified: true },
    payload: {
      tags: Array.from({ length: 25 }, (_, i) => `tag-${i}`),
    },
    expected: 'PERMISSION_DENIED',
  },
];
