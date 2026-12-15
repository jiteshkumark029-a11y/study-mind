# StudyMind Security Specification (Phase 0)

## 1. Data Invariants

1. **Owner Isolation**: Every user profile (`/users/{userId}`) and every user subcollection (`documents`, `pages`, `notes`, `quizzes`, `questionBank`, `revisions`, `plannerTasks`, `studySessions`, `tutorThreads`, `messages`) is strictly owned by `userId`. Only the authenticated, email-verified owner (`request.auth.uid == userId && request.auth.token.email_verified == true`) or a verified Admin may read or write them.
2. **Master Gate Integrity**: Subcollections `pages` and `messages` cannot exist without a valid parent `StudyDocument` or `TutorThread` belonging to the user.
3. **Immutable Ownership & Timestamps**: `ownerId`, `uid`, and `createdAt` cannot be modified after creation. `createdAt` and `updatedAt` must equal `request.time`.
4. **Terminal State Locking**: Once a `QuizSession` reaches `status == 'completed'`, non-admin clients cannot alter the quiz score, answers, or status.
5. **Owner-Only Global Branding**: Only verified owner/admin accounts (`jiteshkumark029@gmail.com` with `email_verified == true` or `/admins/{uid}`) may create, update, or delete `/branding/global`.
6. **Zero Shadow Fields & Bounded Strings/Arrays**: All writes are validated through `isValid[Entity]()` helpers enforcing `hasAll`/`hasOnly`, type checks, string `.size()` limits, and bounded arrays.

## 2. The "Dirty Dozen" Attack Payloads

1. **Cross-Tenant Read**: User B attempts `get` or `list` on `/users/userA/notes`. Must return `PERMISSION_DENIED`.
2. **Unverified Email Write**: User A with `email_verified: false` attempts to create `/users/userA/notes/n1`. Must return `PERMISSION_DENIED`.
3. **Identity Spoofing on Create**: User A attempts to create `/users/userA/notes/n1` with `ownerId: "userB"`. Must return `PERMISSION_DENIED`.
4. **Shadow / Ghost Field Injection**: User A creates `/users/userA` with an extra field `isAdmin: true`. Must return `PERMISSION_DENIED`.
5. **Path Poisoning (Oversized ID)**: User A creates `/users/userA/notes/<200-char-invalid-id!@#>` violating `isValidId()`. Must return `PERMISSION_DENIED`.
6. **Client Timestamp Forgery**: User A creates a note with `createdAt` set to a past timestamp instead of `request.time`. Must return `PERMISSION_DENIED`.
7. **Orphaned Subcollection Write**: User A writes to `/users/userA/documents/missingDoc/pages/p1` where `missingDoc` does not exist. Must return `PERMISSION_DENIED`.
8. **Quiz Score Tampering After Completion**: User A updates `/users/userA/quizzes/q1` when existing `status == 'completed'` to raise `score` from 40 to 100. Must return `PERMISSION_DENIED`.
9. **Non-Admin Branding Hijack**: Standard student User B attempts to update `/branding/global` to change `creatorAttribution`. Must return `PERMISSION_DENIED`.
10. **Email Spoofing Attack on Admin**: User B sets token email to `jiteshkumark029@gmail.com` with `email_verified: false` and writes `/branding/global`. Must return `PERMISSION_DENIED`.
11. **Admin Self-Promotion**: User B attempts to create `/admins/userB`. Must return `PERMISSION_DENIED`.
12. **Resource Exhaustion / Type Poisoning**: User A updates a note with `tags` array of 25 items (> 10 limit) or `title` > 200 chars. Must return `PERMISSION_DENIED`.
