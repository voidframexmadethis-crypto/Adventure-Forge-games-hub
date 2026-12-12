# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Strict Admin Isolation for Studio Records**: `studio_games`, `studio_purchases`, and `analytics_snapshots` contain private business records (Payhip product identifiers, external storage paths, customer email PII, and revenue/traffic telemetry) and MUST only be readable and writable by verified studio admins (`isAdmin()`).
2. **Public Catalog Visibility vs. Draft Privacy**: `public_games` is readable publicly ONLY when `resource.data.status != 'draft'`. Draft listings are strictly restricted to `isAdmin()`. All writes to `public_games` require `isAdmin()`, verified email (`email_verified == true`), strict field key allowlisting, valid ID regex (`^[a-zA-Z0-9_\-]+$`), string length bounds, and server timestamps (`request.time`).
3. **Immutable Ownership & Timestamps**: `ownerId` and `createdAt` must equal `request.auth.uid` and `request.time` on creation and cannot be altered on update (`incoming().ownerId == existing().ownerId`, `incoming().createdAt == existing().createdAt`). `updatedAt` must equal `request.time`.
4. **No Shadow Fields or Unbounded Arrays**: Every document validates exact `hasAll` / `hasOnly` key sets and caps array sizes (`screenshots <= 20`, `supportedDevices <= 20`, `downloadPlatforms <= 15`, `testedInstallPlatforms <= 10`, `daily <= 60`, `recentEvents <= 50`).
5. **Verified Customer Profile Isolation (`/customers/{userId}`)**: Customer account records contain zero credentials/passwords, MUST only be created/updated by the authenticated owner (`request.auth.uid == userId`) whose Firebase email is verified (`email_verified == true`), MUST bind `email` strictly to `request.auth.token.email` (preventing email-impersonation), MUST only be `get`-readable by that UID or `isAdmin()`, and `list` is strictly `isAdmin()` only.

## 2. "Dirty Dozen" Adversarial Payloads (Expected: `PERMISSION_DENIED`)
1. Unauthenticated write to `public_games/test-1`: denied because `isAdmin()` fails.
2. Authenticated non-admin (`attacker@example.com`, `email_verified: true`) read on `studio_games/game-1`: denied because email is neither bootstrapped admin nor in `/admins/{uid}`.
3. Unverified admin email (`tyroxmadethis@gmail.com`, `email_verified: false`) write on `studio_games/game-1`: denied because `request.auth.token.email_verified == true` is required.
4. Non-admin `list` query on `studio_purchases` or `customers`: denied (`allow list: if isAdmin()`).
5. Non-admin `get` on `public_games/draft-1` where `status == 'draft'`: denied because non-admins can only read non-draft records.
6. Non-admin `list` on `public_games` without `status != 'draft'` filter: denied because `allow list` checks `existing().status != 'draft' || isAdmin()`.
7. Admin create on `public_games/bad..id` (invalid path variable with `.`): denied by `isValidId(gameId)`.
8. Admin create on `public_games/ok-1` with shadow key `isAdminOverride: true`: denied by `hasOnly(...)`.
9. Admin create on `public_games/ok-1` with forged `ownerId` (`'other-uid'`): denied by `data.ownerId == request.auth.uid`.
10. Admin create on `public_games/ok-1` with client-forged `createdAt` not matching `request.time`: denied by `data.createdAt == request.time`.
11. Admin update on `public_games/ok-1` altering immutable `createdAt`: denied by `incoming().createdAt == existing().createdAt`.
12. Admin create on `public_games/ok-1` with `description` > 8000 chars or `screenshots.size() > 20`: denied by size/array bounds.
13. Unverified customer (`email_verified: false`) or mismatched email write to `customers/{uid}`: denied by `isEmailVerified()` and `incoming().email.lower() == request.auth.token.email.lower()`.
14. Authenticated customer attempting to read another customer's `/customers/{otherUid}` document: denied because `request.auth.uid == userId` fails.
15. Authenticated customer attempting to create/update `studio_purchases/{id}` (granting self purchase or altering `refunded` -> `verified`): denied because `allow create, update: if isAdmin()`.
16. Authenticated customer attempting to inject purchase/role shadow keys into `/customers/{uid}`: denied by `isValidCustomerAccount()` `hasOnly(...)` allowlist.

