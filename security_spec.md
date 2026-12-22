# TalkBridge AI Firestore Security Specification

## 1. Data Invariants
1. Every document under `/users/{userId}` and its subcollections belongs exclusively to `request.auth.uid == userId` with `request.auth.token.email_verified == true`.
2. Voice enrollment profiles (`/users/{userId}/voiceProfiles/{profileId}`) cannot be created or kept active without explicit `consentGranted == true` on initial authorization and immutable `uid` / `createdAt`.
3. Transcript segments under `/users/{userId}/callHistory/{callId}/segments/{segmentId}` require the parent `callHistory/{callId}` document to exist and belong to `request.auth.uid`.
4. All strings enforce bounded `.size()` limits, IDs match `^[a-zA-Z0-9_\-]+$`, and timestamps match `request.time`.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read/write to `/users/u1`.
2. Authenticated user `u2` attempting `get` or `list` on `/users/u1/private/profile` (PII theft).
3. Authenticated user `u1` creating `/users/u1` with `uid: "u2"` (Identity spoofing).
4. Creating `/users/u1` with an extra shadow field `isAdmin: true` (Shadow field injection).
5. Creating `/users/u1` with `email_verified: false` (Unverified email spoofing).
6. Creating `/users/u1/voiceProfiles/vp1` with `consentGranted: false` (Unauthorized voice profile creation).
7. Updating `/users/u1/voiceProfiles/vp1` attempting to mutate immutable `uid` or `createdAt`.
8. Updating `/users/u1/private/profile` with an unwhitelisted field `planTier: "enterprise"` via shadow key or invalid enum.
9. Creating `/users/u1/contacts/c1` with a 1MB `name` string (Denial of Wallet / Resource poisoning).
10. Creating a document with an invalid path ID containing `/` or `..` or > 128 chars (ID poisoning).
11. Creating `/users/u1/callHistory/call_missing/segments/seg1` when parent `call_missing` does not exist (Orphaned record).
12. Deleting or mutating `/users/u1/callHistory/call1` while setting client-forged `createdAt` instead of `request.time` (Temporal tampering).
