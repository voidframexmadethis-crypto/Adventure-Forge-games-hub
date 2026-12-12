# Passkey-Only Identity Migration

## Goal

Replace Firebase Authentication / Google Sign-In as the customer and owner identity provider with platform passkeys (Face ID, Touch ID, Windows Hello, or a security key), while preserving Firestore data, existing purchases, and the strict separation between Owner and Customer roles.

This is a migration plan, not a claim that the application has already been migrated. The current production login flows must remain available until the replacement is implemented and tested end to end.

## Product experience

- Store browsing and checkout remain available to guests without creating an account.
- Customers may create a lightweight profile by registering a passkey. No Google account or traditional email/password login is required for ordinary profile access.
- The owner uses a passkey in the same interface and receives the Owner ribbon.
- Customer profiles receive the blue Customer tag.
- A profile's role is assigned only by trusted server-side policy. A client must never be able to choose or edit its own role.
- Passkeys prove control of a credential; Face ID/Touch ID verification happens on the device. The application never receives or stores biometric data.

## Existing architecture findings

- `server.ts` already implements WebAuthn challenge, registration, and signature verification endpoints for Owner Studio.
- Existing passkey records are stored in the server's `.data/store.json` store and currently have no customer identity or role association.
- Owner passkey enrollment currently requires an already authenticated Owner Studio session.
- Customer sign-in, customer profiles, purchase-library lookups, and download entitlement checks currently depend on Firebase Authentication ID tokens.
- `src/lib/studioCloudSync.ts` accesses Firestore directly from the browser and checks Firebase Auth state to decide whether the user is an authorized owner.
- `firestore.rules` uses Firebase Auth claims for owner/customer access and has a global default-deny rule.
- Customer purchase entitlements currently match verified Payhip purchase email addresses. Removing email identity without a purchase-claim migration would risk losing legitimate customers' access or exposing purchases to the wrong person.

## Target identity model

Use a server-issued opaque profile ID and a passkey credential association:

- `profiles/{profileId}`: server-managed profile metadata, display name, created/updated timestamps, and role.
- `passkeys/{credentialId}`: credential public key, signature counter, transports, profile ID, and creation metadata. Never store private keys or biometric information.
- Role values are exactly `owner` or `customer`. New self-service registrations are always `customer`.
- The owner role is assigned only during a controlled migration of the already-authorized owner identity. It is never selectable in a registration request.
- Every authenticated API request resolves the passkey session to a profile and checks the required role on the server.

## Purchase ownership and account migration

Before retiring Firebase Authentication:

1. Preserve the current customer UID, verified email, and existing customer document as migration metadata.
2. Provide a safe claim process for existing purchases. A customer must prove control of the old account or provide a verified purchase-claim method before purchases are attached to a new passkey profile.
3. For new guest purchases, use the Payhip webhook's verified transaction record as the source of entitlement. Do not trust a customer-supplied email, game ID, or transaction ID as proof of purchase.
4. Attach verified purchase records to the profile only after the claim has been validated. Keep the original purchase ledger and refund state.
5. Keep download authorization server-side and check both the verified purchase and current refund status for every download.

A passkey alone proves possession of a device credential; it does not prove that a person owns a prior Payhip purchase. That ownership link must be migrated explicitly.

## Firestore and automatic saving

- Keep the existing Firestore database ID and all existing documents.
- Do not make Firestore rules public or allow unauthenticated writes.
- Move privileged Firestore reads/writes behind trusted API operations or another supported server-side identity integration.
- The backend must use a narrowly scoped, securely stored service identity where supported. Never place service-account keys or privileged credentials in browser code.
- Confirm the Cloudflare deployment runtime can securely reach Firestore and protect its server credential before choosing the implementation. Do not assume the Firebase Admin SDK is compatible with the current runtime.
- Preserve document paths and schemas during the first migration. Any schema changes need explicit, reversible migration steps.
- Automatic saves should occur after validated owner actions and report success/failure to the UI; never silently claim a save succeeded when the write failed.

## WebAuthn requirements

- Use HTTPS and a fixed, explicitly configured RP ID and allowed origin. Do not derive trusted origins from arbitrary request headers.
- Use cryptographically random, short-lived, single-use challenges.
- Verify challenge, origin, RP ID hash, user-presence and user-verification flags, signature, and credential ownership on every assertion.
- Bind each credential to one profile and prevent cross-profile credential substitution.
- Apply rate limits to challenge and verification endpoints.
- Support multiple passkeys per profile and a recovery path that does not silently downgrade to an insecure shared PIN.
- Use secure, HttpOnly, SameSite cookies for browser sessions where the hosting architecture permits; otherwise use short-lived, revocable server sessions with CSRF protection for cookie-authenticated mutations.

## Safe implementation phases

1. **Inventory and tests:** map every Firebase Auth dependency, Firestore operation, customer API, Payhip webhook, and download gate. Add tests around existing role and purchase rules.
2. **Identity service:** generalize WebAuthn records to bind credentials to profile IDs and roles. Add customer registration, passkey login, session, logout, and recovery APIs. Default all public registrations to customer.
3. **Owner migration:** securely bind the existing owner identity to a passkey without removing the existing recovery route until the new passkey login is proven.
4. **Customer migration:** add passkey customer profiles and a verified purchase-claim flow. Preserve old account-to-purchase mappings.
5. **Firestore migration:** move each owner/customer cloud operation behind role-checked backend APIs, preserving current Firestore data and schemas. Verify backup and rollback before changing rules.
6. **UI migration:** add the shared passkey experience, blue Customer tag, and gold Owner ribbon. Keep guest checkout and browsing.
7. **Retirement:** remove Firebase Auth SDK usage, Google provider configuration, Firebase ID-token verification, and obsolete UI only after all routes, tests, existing customer migrations, and production smoke tests pass.

## Release blockers / acceptance checks

- An unauthenticated visitor can browse and complete the supported guest checkout flow.
- A new passkey registration can only create a Customer profile.
- A customer cannot reach any Owner API, even by editing browser state, API payloads, local storage, or displayed tags.
- The migrated owner passkey can access Owner Studio and all required Firestore-backed features.
- Existing customer profiles and Payhip purchases remain available to their rightful owners after migration.
- Refunded purchases remain inaccessible for download.
- Firestore remains default-deny to direct unauthenticated clients.
- No Google Sign-In button, Firebase Auth redirect, or Firebase ID-token dependency remains after the retirement phase.
- No production data is deleted, reset, or made publicly writable.
- The migration has a tested rollback path before production cutover.
