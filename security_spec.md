# IMC Cloud Sync — Security Specification (Phase 0 TDD)

## 1. Core Data Invariants
1. **Master Gate & Workspace Membership**: Every operational subcollection under `/workspaces/{workspaceId}/...` requires the parent workspace to exist and the caller to be either a verified workspace member (`/workspaces/{workspaceId}/members/{uid}` with `status == 'active'`), workspace owner (`ownerUid == request.auth.uid`), or bootstrapped admin (`nexgriddigital@gmail.com` with `email_verified == true`).
2. **PII Isolation**: User email addresses are stored exclusively in `/users/{userId}` and readable only by `request.auth.uid == userId` or verified bootstrapped admin. Shared workspace collections exclude `email`, `phone`, `address`, and password credentials.
3. **Identity Integrity**: Every created document must bind `ownerUid == request.auth.uid`, and updates must preserve `ownerUid` and `createdAt` immutably.
4. **Temporal Integrity**: `createdAt == request.time` on `create`; `updatedAt == request.time` on `update`.
5. **Immutable Audit Trail**: `/workspaces/{workspaceId}/auditLogs/{auditId}` is strictly append-only (`update` and `delete` unconditionally denied).
6. **Terminal State Locking**: Terminal statuses (`paid`, `rejected`, `completed`) cannot be overwritten by non-admin callers.
7. **Array & String Bounds**: Every string enforces `.size()` limits matching `firebase-blueprint.json`; `discrepancyFlags` is bounded to `<= 5` items in the explicit allowlist.

## 2. The "Dirty Dozen" Attack Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: Read `/workspaces/tm_auditors_hq/expenses/exp_001` with `request.auth == null`.
2. **Unverified Email Spoof**: Write `/workspaces/tm_auditors_hq` with `request.auth.token.email == 'nexgriddigital@gmail.com'` and `email_verified == false`.
3. **Shadow Field Injection**: Create `/workspaces/tm_auditors_hq/expenses/exp_999` with an extra ghost key `isVerified: true`.
4. **UID Spoofing on Create**: Create `/workspaces/tm_auditors_hq/leaves/lv_999` with `ownerUid: 'other_uid'`.
5. **Cross-User PII Read**: Read `/users/victim_uid` as non-owner, non-admin authenticated user.
6. **Self-Assigned Admin / Role Escalation**: Update `/workspaces/tm_auditors_hq/members/attacker_uid` changing `imcRole` to `tech_advisor`.
7. **ID Poisoning**: Create `/workspaces/tm_auditors_hq/leaves/<200-char-invalid$id>` containing invalid characters or exceeding 128 chars.
8. **Backdated Client Timestamp**: Create `/workspaces/tm_auditors_hq/expenses/exp_999` with a fake `createdAt` not equal to `request.time`.
9. **Immutable Field Mutation**: Update `/workspaces/tm_auditors_hq/expenses/exp_001` altering `createdAt` or `ownerUid`.
10. **Audit Log Tampering**: Attempt `update` or `delete` on `/workspaces/tm_auditors_hq/auditLogs/aud_001`.
11. **Terminal State Bypass**: Non-admin attempt to mutate an expense already in `paid` or `rejected` status.
12. **Blanket List Scraping**: Non-member authenticated user calling `list` on `/workspaces/tm_auditors_hq/expenses`.
