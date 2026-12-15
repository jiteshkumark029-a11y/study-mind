# StudyMind — AI Study Companion

Crafted by Jitesh Kumar.

## 1. Project Structure

- `server.ts` — Express + Vite dev/production server with Firebase ID token verification and hourly rate-limiting.
- `server/aiProvider.ts` — Configurable server-side AI provider interface (`@google/genai` Interactions API).
- `functions/src/index.ts` — Firebase Cloud Functions v2 HTTP API handler for Firebase Hosting deployments.
- `src/firebase/client.ts` — Firebase client SDK initialization (`Auth`, `Firestore` with explicit database ID, `Storage`) and structured error handler.
- `src/services/` — `pdfParser.ts` (`pdfjs-dist`), `pdfExport.ts` (`jspdf`), `aiClient.ts`, `firestoreData.ts`.
- `src/components/` — `DashboardView`, `PdfAssistantView`, `AiTutorView`, `NotesView`, `QuizView`, `RevisionView`, `PlannerView`, `AnalyticsView`, `BrandingStudioView`, `SettingsView`, `AboutView`, `AuthGate`, `PWAControls`, `ErrorBoundary`.
- `firestore.rules` & `storage.rules` — Owner-isolated security rules with schema validation and admin-only global branding.
- `firebase-blueprint.json` — Intermediate representation of Firestore entities and collection paths.

## 2. Firebase Setup Guide

1. Provisioned project config lives in `firebase-applet-config.json`.
2. **Google Sign-In** is active immediately.
3. **Email/Password Sign-In & Verification**: In Firebase Console -> **Authentication > Sign-in method**, enable **Email/Password** so students can register, verify email, and use Forgot Password.
4. **Firebase Storage**: In Firebase Console -> **Storage**, initialize the default bucket and deploy `storage.rules` (`firebase deploy --only storage`) so raw PDF binaries sync alongside the Firestore page text index.
5. **Security Rules**: Deploy `firestore.rules` (`firebase deploy --only firestore:rules`).

## 3. AI Provider Configuration

Set secrets on the server (never in client code):
- `GEMINI_API_KEY` — Required for Gemini AI (`gemini-4-hydrogen` default via `@google/genai` Interactions API).
- `AI_PROVIDER` — Defaults to `gemini`.
- `AI_MODEL` — Defaults to `gemini-4-hydrogen`.
- `AI_RATE_LIMIT_PER_HOUR` — Per-user hourly request cap (default `60`).
- `OCR_SERVICE_URL` / `OCR_SERVICE_TOKEN` — Optional external OCR endpoint for scanned image-only PDFs.

## 4. Local Setup & Deployment

```bash
npm install
npm run dev        # Runs server.ts with Vite middleware on port 3000
npm run lint       # TypeScript type-check
npm run build      # Builds production SPA into dist/
npm start          # Runs production server
```

To deploy to Firebase Hosting + Cloud Functions:

```bash
npm run build
firebase deploy --only firestore:rules,storage,hosting,functions
```

## 5. Verification Checklist

- Run `npx eslint firestore.rules` to audit Firestore security rules.
- Review `security_spec.md` and `firestore.rules.test.ts` for the 12 negative security test cases.
- Verify Sign-In, Email Verification Gate, PDF upload/page citations, AI Tutor styles, Note autosave/PDF export, Quiz grading/Question Bank, Spaced Repetition, Weekly Planner drag-and-drop, Analytics charts, and Owner Branding Studio.
