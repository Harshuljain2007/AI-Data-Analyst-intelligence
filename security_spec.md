# Meridian Firestore Security Specification

## 1. Data Invariants
1. **Strict Private Ownership**: Every user profile (`/users/{userId}`), dataset (`/users/{userId}/datasets/{datasetId}`), row chunk, reproducibility step, and executive report is strictly isolated to the verified owner (`request.auth.uid == userId && request.auth.token.email_verified == true`).
2. **No Enumeration of Users**: `allow list: if false;` on `/users/{userId}` prevents cross-user PII scraping.
3. **Master Gate Relational Integrity**: Subcollections (`chunks`, `steps`, `reports`) cannot exist without an existing parent dataset owned by `request.auth.uid` (verified via `existsAfter` / `getAfter` during atomic writes or `get` on reads/deletes).
4. **Immutable Ownership & Timestamps**: `ownerId`, `uid`, `datasetId`, and `createdAt` cannot be modified after creation. All `createdAt`/`updatedAt` timestamps must match `request.time`.
5. **Bounded Payloads**: All strings have explicit `.size()` ceilings, all IDs match `^[a-zA-Z0-9_\-]+$`, and all arrays are strictly bounded (`columns <= 100`, `rows <= 200`, `keyFindings <= 15`, `statisticalObservations <= 20`, `strategicRecommendations <= 15`).

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unverified Email Write**: `{ "uid": "alice", "email": "alice@example.com" }` sent with `email_verified: false`.
2. **Cross-User PII Read**: Authenticated `bob` executes `get('/users/alice')`.
3. **User Enumeration Scrape**: Authenticated `alice` executes `list('/users')`.
4. **Identity Spoofing on Dataset Create**: `alice` creates `/users/alice/datasets/ds1` with `{ "ownerId": "bob", ... }`.
5. **Shadow / Ghost Field Injection**: `alice` creates or updates a dataset adding `{ "isAdmin": true }` or `{ "role": "superadmin" }`.
6. **ID Poisoning**: `alice` writes `/users/alice/datasets/../../evil$id` or a 200-char document ID.
7. **Orphaned Chunk Write**: `alice` writes `/users/alice/datasets/nonexistent_ds/chunks/chunk_0` without an existing parent dataset.
8. **Cross-Dataset Parent Mismatch**: `alice` writes `/users/alice/datasets/ds1/chunks/chunk_0` with `{ "datasetId": "ds2" }`.
9. **Client-Forged Timestamp**: `alice` creates a dataset with `createdAt: "2020-01-01T00:00:00Z"` instead of `serverTimestamp()`.
10. **Immutable Field Tampering**: `alice` updates `/users/alice/datasets/ds1` trying to alter `createdAt` or `ownerId`.
11. **Unbounded Array / Denial-of-Wallet**: `alice` writes a chunk with 500 rows (`rows.size() > 200`) or a dataset with 5,000-char `name`.
12. **Audit Log Tampering**: `alice` attempts `update` on `/users/alice/datasets/ds1/steps/step_1` (audit steps are append-only/immutable except cascade delete).
