import type { User } from 'firebase/auth';
import { signInWithPopup, signOut } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  OperationType,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
} from './firebase.ts';
import type {
  AuditLogRecord,
  DiscrepancyFlag,
  ExpenseRequestRecord,
  LeaveRequestRecord,
  LocalSyncExportBundle,
  MaintenanceExpenseRecord,
  MeetingRequestRecord,
  PaymentRecord,
  RemoteSyncBundle,
  SummonsRecord,
  SyncWorkspaceConfigPayload,
  UserRecord,
  UserRole,
} from '../shared/types.ts';

export type { LocalSyncExportBundle, RemoteSyncBundle, SyncWorkspaceConfigPayload };

// Exact schema limits mirrored from firebase-blueprint.json
export const BLUEPRINT_LIMITS = {
  idRegex: /^[a-zA-Z0-9_-]+$/,
  dateRegex: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  fiscalYearRegex: /^[0-9]{4}$/,
  maxIdLen: 128,
  maxNameLen: 120,
  maxUsernameLen: 80,
  maxDescLen: 300,
  maxNotesLen: 1000,
  maxReasonLen: 200,
  maxShortTextLen: 500,
  maxFileNameLen: 200,
  maxFlagsLen: 5,
  queryLimit: 50,
} as const;

export const DEFAULT_ADMIN_EMAIL = 'nexgriddigital@gmail.com';
export const DEFAULT_FIRM_WORKSPACE_ID = 'tm_auditors_hq';

export function sanitizeId(raw: string, fallbackPrefix = 'rec'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, BLUEPRINT_LIMITS.maxIdLen);
  if (cleaned.length > 0 && BLUEPRINT_LIMITS.idRegex.test(cleaned)) {
    return cleaned;
  }
  return `${fallbackPrefix}_id`;
}

export function clampText(raw: string | null | undefined, maxLen: number, fallback = ''): string {
  const s = String(raw ?? fallback).trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

export function normalizeDateStr(raw: string | null | undefined): string {
  const trimmed = String(raw ?? '').trim().slice(0, 10);
  if (BLUEPRINT_LIMITS.dateRegex.test(trimmed)) return trimmed;
  return new Date().toISOString().slice(0, 10);
}

export function resolveWorkspaceId(firebaseUser: User, overrideWorkspaceId?: string | null): string {
  if (overrideWorkspaceId && overrideWorkspaceId.trim()) {
    return sanitizeId(overrideWorkspaceId.trim(), 'ws');
  }
  if (
    firebaseUser.emailVerified &&
    firebaseUser.email?.toLowerCase() === DEFAULT_ADMIN_EMAIL
  ) {
    return DEFAULT_FIRM_WORKSPACE_ID;
  }
  return sanitizeId(`ws_${firebaseUser.uid.slice(0, 24)}`, 'ws');
}

// Sync payload types imported and re-exported from ../shared/types.ts

export function toIsoTimestamp(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val) return val;
  return new Date().toISOString();
}

export function buildLeaveCloudDoc(l: LeaveRequestRecord, ownerUid: string, isCreate: boolean) {
  const docData: Record<string, unknown> = {
    id: sanitizeId(l.id, 'lv'),
    ownerUid: sanitizeId(ownerUid, 'uid'),
    userId: sanitizeId(l.userId, 'usr'),
    employeeName: clampText(l.employeeName, BLUEPRINT_LIMITS.maxNameLen, 'Staff'),
    employeeTitle: clampText(l.employeeTitle, BLUEPRINT_LIMITS.maxNameLen, 'Staff'),
    department: clampText(l.department, BLUEPRINT_LIMITS.maxNameLen, 'Audit'),
    startDate: normalizeDateStr(l.startDate),
    returnDate: normalizeDateStr(l.returnDate),
    reason: clampText(l.reason, BLUEPRINT_LIMITS.maxReasonLen, 'Leave'),
    notes: clampText(l.notes, BLUEPRINT_LIMITS.maxNotesLen),
    status: l.status,
    updatedAt: serverTimestamp(),
  };
  if (l.reviewedBy) docData.reviewedBy = clampText(l.reviewedBy, BLUEPRINT_LIMITS.maxIdLen);
  if (l.reviewedByName) docData.reviewedByName = clampText(l.reviewedByName, BLUEPRINT_LIMITS.maxNameLen);
  if (l.reviewNotes) docData.reviewNotes = clampText(l.reviewNotes, BLUEPRINT_LIMITS.maxNotesLen);
  if (isCreate) docData.createdAt = serverTimestamp();
  return docData;
}

export function buildExpenseCloudDoc(e: ExpenseRequestRecord, ownerUid: string, isCreate: boolean) {
  const docData: Record<string, unknown> = {
    id: sanitizeId(e.id, 'exp'),
    ownerUid: sanitizeId(ownerUid, 'uid'),
    requesterId: sanitizeId(e.requesterId, 'usr'),
    requesterName: clampText(e.requesterName, BLUEPRINT_LIMITS.maxNameLen, 'Staff'),
    requesterRole: e.requesterRole,
    description: clampText(e.description, BLUEPRINT_LIMITS.maxDescLen, 'Expense'),
    category: clampText(e.category, BLUEPRINT_LIMITS.maxNameLen, 'General'),
    requestedAmount: Math.max(0.01, Number(e.requestedAmount) || 0.01),
    submissionDate: normalizeDateStr(e.submissionDate),
    notes: clampText(e.notes, BLUEPRINT_LIMITS.maxNotesLen),
    status: e.status,
    updatedAt: serverTimestamp(),
  };
  if (typeof e.approvedAmount === 'number') {
    docData.approvedAmount = Math.max(0, e.approvedAmount);
  }
  if (e.approvedBy) docData.approvedBy = clampText(e.approvedBy, BLUEPRINT_LIMITS.maxIdLen);
  if (e.approvedByName) docData.approvedByName = clampText(e.approvedByName, BLUEPRINT_LIMITS.maxNameLen);
  if (e.rejectionReason) {
    docData.rejectionReason = clampText(e.rejectionReason, BLUEPRINT_LIMITS.maxShortTextLen);
  }
  if (isCreate) docData.createdAt = serverTimestamp();
  return docData;
}

export function buildPaymentCloudDoc(p: PaymentRecord, ownerUid: string, isCreate: boolean) {
  const allowedFlags: DiscrepancyFlag[] = [
    'AMOUNT_DISCREPANCY',
    'MISSING_RECEIPT',
    'DUPLICATE_REFERENCE',
  ];
  const flags = (p.discrepancyFlags || [])
    .filter((f): f is DiscrepancyFlag => allowedFlags.includes(f))
    .slice(0, BLUEPRINT_LIMITS.maxFlagsLen);

  const docData: Record<string, unknown> = {
    id: sanitizeId(p.id, 'pay'),
    ownerUid: sanitizeId(ownerUid, 'uid'),
    expenseId: sanitizeId(p.expenseId, 'exp'),
    paidBy: sanitizeId(p.paidBy, 'usr'),
    paidByName: clampText(p.paidByName, BLUEPRINT_LIMITS.maxNameLen, 'Receptionist'),
    authorizedAmount: Math.max(0, Number(p.authorizedAmount) || 0),
    actualAmountPaid: Math.max(0.01, Number(p.actualAmountPaid) || 0.01),
    paymentDate: normalizeDateStr(p.paymentDate),
    paymentMethod: clampText(p.paymentMethod, 80, 'Bank Transfer'),
    paymentReference: clampText(p.paymentReference, BLUEPRINT_LIMITS.maxNameLen),
    notes: clampText(p.notes, BLUEPRINT_LIMITS.maxNotesLen),
    verificationStatus: p.verificationStatus,
    discrepancyFlags: flags,
    updatedAt: serverTimestamp(),
  };
  if (p.receiptFileName) {
    docData.receiptFileName = clampText(p.receiptFileName, BLUEPRINT_LIMITS.maxFileNameLen);
  }
  if (p.verifiedBy) docData.verifiedBy = clampText(p.verifiedBy, BLUEPRINT_LIMITS.maxIdLen);
  if (p.verifiedByName) docData.verifiedByName = clampText(p.verifiedByName, BLUEPRINT_LIMITS.maxNameLen);
  if (p.verificationNotes) {
    docData.verificationNotes = clampText(p.verificationNotes, BLUEPRINT_LIMITS.maxNotesLen);
  }
  if (isCreate) docData.createdAt = serverTimestamp();
  return docData;
}

export function buildStaffCloudDoc(u: UserRecord, ownerUid: string, isCreate: boolean) {
  // Strictly non-PII fields (excludes email, phone, password credentials)
  const docData: Record<string, unknown> = {
    id: sanitizeId(u.id, 'usr'),
    ownerUid: sanitizeId(ownerUid, 'uid'),
    username: clampText(u.username, BLUEPRINT_LIMITS.maxUsernameLen, 'user'),
    fullName: clampText(u.fullName, BLUEPRINT_LIMITS.maxNameLen, 'Staff Member'),
    role: u.role,
    department: clampText(u.department, BLUEPRINT_LIMITS.maxNameLen, 'Audit'),
    jobTitle: clampText(u.jobTitle, BLUEPRINT_LIMITS.maxNameLen, 'Auditor'),
    isActive: Boolean(u.isActive),
    isHiddenFromDirectory: Boolean(u.isHiddenFromDirectory),
    updatedAt: serverTimestamp(),
  };
  if (isCreate) docData.createdAt = serverTimestamp();
  return docData;
}

export function buildSummonsCloudDoc(s: SummonsRecord, ownerUid: string, isCreate: boolean) {
  const docData: Record<string, unknown> = {
    id: sanitizeId(s.id, 'sum'),
    ownerUid: sanitizeId(ownerUid, 'uid'),
    issuedBy: sanitizeId(s.issuedBy, 'usr'),
    issuedByName: clampText(s.issuedByName, BLUEPRINT_LIMITS.maxNameLen, 'Principal'),
    recipientId: sanitizeId(s.recipientId, 'usr'),
    recipientName: clampText(s.recipientName, BLUEPRINT_LIMITS.maxNameLen, 'Staff'),
    recipientRole: s.recipientRole,
    reason: clampText(s.reason, BLUEPRINT_LIMITS.maxReasonLen, 'Summons'),
    message: clampText(s.message, BLUEPRINT_LIMITS.maxNotesLen, 'Please report.'),
    status: s.status,
    responseType: s.response?.responseType ?? 'none',
    updatedAt: serverTimestamp(),
  };
  if (s.response?.responseNote) {
    docData.responseNote = clampText(s.response.responseNote, BLUEPRINT_LIMITS.maxShortTextLen);
  }
  if (isCreate) docData.createdAt = serverTimestamp();
  return docData;
}

export function buildMeetingCloudDoc(m: MeetingRequestRecord, ownerUid: string, isCreate: boolean) {
  const docData: Record<string, unknown> = {
    id: sanitizeId(m.id, 'mtg'),
    ownerUid: sanitizeId(ownerUid, 'uid'),
    requesterId: sanitizeId(m.requesterId, 'usr'),
    requesterName: clampText(m.requesterName, BLUEPRINT_LIMITS.maxNameLen, 'Staff'),
    requesterRole: m.requesterRole,
    reason: clampText(m.reason, BLUEPRINT_LIMITS.maxReasonLen, 'Meeting'),
    explanation: clampText(m.explanation, BLUEPRINT_LIMITS.maxNotesLen),
    requestedDate: normalizeDateStr(m.requestedDate),
    status: m.status,
    updatedAt: serverTimestamp(),
  };
  if (m.decisionNotes) {
    docData.decisionNotes = clampText(m.decisionNotes, BLUEPRINT_LIMITS.maxNotesLen);
  }
  if (m.decidedBy) docData.decidedBy = clampText(m.decidedBy, BLUEPRINT_LIMITS.maxIdLen);
  if (m.decidedByName) docData.decidedByName = clampText(m.decidedByName, BLUEPRINT_LIMITS.maxNameLen);
  if (isCreate) docData.createdAt = serverTimestamp();
  return docData;
}

export function buildMaintenanceCloudDoc(
  m: MaintenanceExpenseRecord,
  ownerUid: string,
  isCreate: boolean
) {
  const docData: Record<string, unknown> = {
    id: sanitizeId(m.id, 'mnt'),
    ownerUid: sanitizeId(ownerUid, 'uid'),
    submittedBy: sanitizeId(m.submittedBy, 'usr'),
    submittedByName: clampText(m.submittedByName, BLUEPRINT_LIMITS.maxNameLen, 'Tech Advisor'),
    category: clampText(m.category, BLUEPRINT_LIMITS.maxNameLen, 'Hardware'),
    itemDescription: clampText(m.itemDescription, BLUEPRINT_LIMITS.maxDescLen, 'Maintenance Item'),
    estimatedCost: Math.max(0, Number(m.estimatedCost) || 0),
    receiptAvailable: Boolean(m.receiptAvailable),
    submissionDate: normalizeDateStr(m.submissionDate),
    status: m.status,
    updatedAt: serverTimestamp(),
  };
  if (typeof m.actualCost === 'number') docData.actualCost = Math.max(0, m.actualCost);
  if (m.receiptFileName) {
    docData.receiptFileName = clampText(m.receiptFileName, BLUEPRINT_LIMITS.maxFileNameLen);
  }
  if (m.noReceiptReason) {
    docData.noReceiptReason = clampText(m.noReceiptReason, BLUEPRINT_LIMITS.maxShortTextLen);
  }
  if (m.reviewedBy) docData.reviewedBy = clampText(m.reviewedBy, BLUEPRINT_LIMITS.maxIdLen);
  if (m.reviewedByName) docData.reviewedByName = clampText(m.reviewedByName, BLUEPRINT_LIMITS.maxNameLen);
  if (m.reviewNotes) docData.reviewNotes = clampText(m.reviewNotes, BLUEPRINT_LIMITS.maxShortTextLen);
  if (isCreate) docData.createdAt = serverTimestamp();
  return docData;
}

export async function signInCloudWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutCloud(): Promise<void> {
  await signOut(auth);
}

export async function ensureCloudWorkspaceSetup(
  firebaseUser: User,
  imcUser: UserRecord,
  overrideWorkspaceId?: string | null
): Promise<string> {
  const uid = sanitizeId(firebaseUser.uid, 'uid');
  const workspaceId = resolveWorkspaceId(firebaseUser, overrideWorkspaceId);

  // 1. Ensure private PII-isolated user profile (/users/{uid})
  const userDocPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid,
        email: clampText(firebaseUser.email || 'user@tmauditors.et', 200),
        displayName: clampText(firebaseUser.displayName || imcUser.fullName, 120),
        defaultWorkspaceId: workspaceId,
        linkedImcUserId: clampText(imcUser.id, 128),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        displayName: clampText(firebaseUser.displayName || imcUser.fullName, 120),
        defaultWorkspaceId: workspaceId,
        linkedImcUserId: clampText(imcUser.id, 128),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userDocPath);
  }

  // 2. Ensure workspace root (/workspaces/{workspaceId})
  const wsDocPath = `workspaces/${workspaceId}`;
  const wsRef = doc(db, 'workspaces', workspaceId);
  try {
    const wsSnap = await getDoc(wsRef);
    if (!wsSnap.exists()) {
      await setDoc(wsRef, {
        id: workspaceId,
        ownerUid: uid,
        firmName: 'Tibebe Mengistu Authorized Auditors',
        currencyCode: 'ETB',
        fiscalYear: '2026',
        employeeToEmployeeMessaging: true,
        requireReceiptThresholdEtb: 500,
        maintenanceMode: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, wsDocPath);
  }

  // 3. Ensure active workspace member record (/workspaces/{workspaceId}/members/{uid})
  const memberPath = `workspaces/${workspaceId}/members/${uid}`;
  const memberRef = doc(db, 'workspaces', workspaceId, 'members', uid);
  try {
    const mSnap = await getDoc(memberRef);
    if (!mSnap.exists()) {
      await setDoc(memberRef, {
        uid,
        workspaceId,
        displayName: clampText(firebaseUser.displayName || imcUser.fullName, 120),
        imcRole: imcUser.role,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, memberPath);
  }

  return workspaceId;
}

const TERMINAL_LEAVE_STATUSES = new Set(['approved', 'rejected']);
const TERMINAL_EXPENSE_STATUSES = new Set(['paid', 'rejected']);
const TERMINAL_MEETING_STATUSES = new Set(['accepted', 'rejected']);
const TERMINAL_MAINTENANCE_STATUSES = new Set(['completed', 'rejected']);

export function isSameCloudScalar(a: unknown, b: unknown): boolean {
  return (a ?? null) === (b ?? null);
}

export function shouldSkipCloudUpdate(
  existingData: Record<string, unknown>,
  incomingData: Record<string, unknown>,
  keysToCompare: string[],
  isAdminUser: boolean,
  terminalCheck?: (existingData: Record<string, unknown>) => boolean
): boolean {
  if (!isAdminUser && terminalCheck && terminalCheck(existingData)) {
    return true;
  }
  return keysToCompare.every((k) => {
    const a = existingData[k];
    const b = incomingData[k];
    if (Array.isArray(a) || Array.isArray(b)) {
      const arrA = Array.isArray(a) ? a : [];
      const arrB = Array.isArray(b) ? b : [];
      return arrA.length === arrB.length && arrA.every((item, idx) => item === arrB[idx]);
    }
    return isSameCloudScalar(a, b);
  });
}

async function upsertCloudDoc(
  pathSegments: [string, string, string, string],
  buildPayload: (isCreate: boolean) => Record<string, unknown>,
  keysToCompare: string[],
  isAdminUser: boolean,
  terminalCheck?: (existingData: Record<string, unknown>) => boolean
): Promise<boolean> {
  const fullPath = pathSegments.join('/');
  const ref = doc(db, ...pathSegments);
  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, buildPayload(true));
      return true;
    }
    const existingData = existingSnap.data() as Record<string, unknown>;
    const updatePayload = buildPayload(false);
    if (
      shouldSkipCloudUpdate(
        existingData,
        updatePayload,
        keysToCompare,
        isAdminUser,
        terminalCheck
      )
    ) {
      return false;
    }
    await updateDoc(ref, updatePayload);
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, fullPath);
  }
}

export async function pushLocalBundleToCloud(
  workspaceId: string,
  firebaseUser: User,
  bundle: LocalSyncExportBundle
): Promise<{ pushedCount: number }> {
  const uid = sanitizeId(firebaseUser.uid, 'uid');
  const isAdminUser =
    Boolean(firebaseUser.emailVerified) &&
    firebaseUser.email?.toLowerCase() === DEFAULT_ADMIN_EMAIL;
  let pushedCount = 0;

  // Update workspace config only if changed
  const wsPath = `workspaces/${workspaceId}`;
  try {
    const wsRef = doc(db, 'workspaces', workspaceId);
    const wsSnap = await getDoc(wsRef);
    const fyRaw = clampText(bundle.config.fiscal_year, 10, '2026');
    const fiscalYear = BLUEPRINT_LIMITS.fiscalYearRegex.test(fyRaw) ? fyRaw : '2026';
    const nextConfig = {
      firmName: clampText(bundle.config.firm_name, 160, 'Tibebe Mengistu Authorized Auditors'),
      currencyCode: clampText(bundle.config.currency_code, 8, 'ETB'),
      fiscalYear,
      employeeToEmployeeMessaging: bundle.config.employee_to_employee_messaging !== 'false',
      requireReceiptThresholdEtb: Math.max(
        0,
        Number(bundle.config.require_receipt_threshold_etb || 500) || 500
      ),
      maintenanceMode: bundle.config.maintenance_mode === 'true',
    };
    const existingWs = wsSnap.exists() ? (wsSnap.data() as Record<string, unknown>) : null;
    if (
      !existingWs ||
      !shouldSkipCloudUpdate(
        existingWs,
        nextConfig,
        [
          'firmName',
          'currencyCode',
          'fiscalYear',
          'employeeToEmployeeMessaging',
          'requireReceiptThresholdEtb',
          'maintenanceMode',
        ],
        isAdminUser
      )
    ) {
      await updateDoc(wsRef, {
        ...nextConfig,
        updatedAt: serverTimestamp(),
      });
      pushedCount += 1;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, wsPath);
  }

  const localUserIds = new Set<string>();
  for (const u of bundle.users.slice(0, BLUEPRINT_LIMITS.queryLimit)) {
    const id = sanitizeId(u.id, 'usr');
    localUserIds.add(id);
    const changed = await upsertCloudDoc(
      ['workspaces', workspaceId, 'staffProfiles', id],
      (c) => buildStaffCloudDoc(u, uid, c),
      ['username', 'fullName', 'role', 'department', 'jobTitle', 'isActive', 'isHiddenFromDirectory'],
      isAdminUser
    );
    if (changed) pushedCount += 1;
  }

  try {
    const remoteStaffSnap = await getDocs(
      query(collection(db, 'workspaces', workspaceId, 'staffProfiles'), limit(BLUEPRINT_LIMITS.queryLimit))
    );
    for (const remoteDoc of remoteStaffSnap.docs) {
      const data = remoteDoc.data();
      if (data?.role === 'tech_advisor') continue;
      if (!localUserIds.has(remoteDoc.id)) {
        try {
          await deleteDoc(remoteDoc.ref);
          pushedCount += 1;
        } catch (delErr) {
          handleFirestoreError(
            delErr,
            OperationType.DELETE,
            `workspaces/${workspaceId}/staffProfiles/${remoteDoc.id}`
          );
        }
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `workspaces/${workspaceId}/staffProfiles`);
  }

  for (const l of bundle.leaves.slice(0, BLUEPRINT_LIMITS.queryLimit)) {
    const id = sanitizeId(l.id, 'lv');
    const changed = await upsertCloudDoc(
      ['workspaces', workspaceId, 'leaves', id],
      (c) => buildLeaveCloudDoc(l, uid, c),
      ['status', 'notes', 'reviewedBy', 'reviewNotes'],
      isAdminUser,
      (ex) => TERMINAL_LEAVE_STATUSES.has(String(ex.status || ''))
    );
    if (changed) pushedCount += 1;
  }

  for (const e of bundle.expenses.slice(0, BLUEPRINT_LIMITS.queryLimit)) {
    const id = sanitizeId(e.id, 'exp');
    const changed = await upsertCloudDoc(
      ['workspaces', workspaceId, 'expenses', id],
      (c) => buildExpenseCloudDoc(e, uid, c),
      ['status', 'approvedAmount', 'approvedBy', 'rejectionReason', 'notes'],
      isAdminUser,
      (ex) => TERMINAL_EXPENSE_STATUSES.has(String(ex.status || ''))
    );
    if (changed) pushedCount += 1;
  }

  for (const p of bundle.payments.slice(0, BLUEPRINT_LIMITS.queryLimit)) {
    const id = sanitizeId(p.id, 'pay');
    const changed = await upsertCloudDoc(
      ['workspaces', workspaceId, 'payments', id],
      (c) => buildPaymentCloudDoc(p, uid, c),
      ['verificationStatus', 'discrepancyFlags', 'verifiedBy', 'verificationNotes', 'notes'],
      isAdminUser,
      (ex) => String(ex.verificationStatus || '') === 'verified'
    );
    if (changed) pushedCount += 1;
  }

  for (const s of bundle.summons.slice(0, BLUEPRINT_LIMITS.queryLimit)) {
    const id = sanitizeId(s.id, 'sum');
    const changed = await upsertCloudDoc(
      ['workspaces', workspaceId, 'summons', id],
      (c) => buildSummonsCloudDoc(s, uid, c),
      ['status', 'responseType', 'responseNote'],
      isAdminUser
    );
    if (changed) pushedCount += 1;
  }

  for (const m of bundle.meetings.slice(0, BLUEPRINT_LIMITS.queryLimit)) {
    const id = sanitizeId(m.id, 'mtg');
    const changed = await upsertCloudDoc(
      ['workspaces', workspaceId, 'meetings', id],
      (c) => buildMeetingCloudDoc(m, uid, c),
      ['status', 'decisionNotes', 'decidedBy'],
      isAdminUser,
      (ex) => TERMINAL_MEETING_STATUSES.has(String(ex.status || ''))
    );
    if (changed) pushedCount += 1;
  }

  for (const mnt of bundle.maintenance.slice(0, BLUEPRINT_LIMITS.queryLimit)) {
    const id = sanitizeId(mnt.id, 'mnt');
    const changed = await upsertCloudDoc(
      ['workspaces', workspaceId, 'maintenance', id],
      (c) => buildMaintenanceCloudDoc(mnt, uid, c),
      ['status', 'actualCost', 'reviewedBy', 'reviewNotes'],
      isAdminUser,
      (ex) => TERMINAL_MAINTENANCE_STATUSES.has(String(ex.status || ''))
    );
    if (changed) pushedCount += 1;
  }

  // Append-only audit logs: create if absent (never update)
  for (const aud of bundle.auditLogs.slice(0, 20)) {
    const id = sanitizeId(aud.id, 'aud');
    const audPath = `workspaces/${workspaceId}/auditLogs/${id}`;
    const ref = doc(db, 'workspaces', workspaceId, 'auditLogs', id);
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          id,
          ownerUid: uid,
          userId: clampText(aud.userId, 128, 'system'),
          userName: clampText(aud.userName, 120, 'System'),
          userRole: clampText(aud.userRole, 40, 'system'),
          action: clampText(aud.action, 120, 'EVENT'),
          module: clampText(aud.module, 80, 'system'),
          affectedRecord: clampText(aud.affectedRecord, 160, 'record'),
          summary: clampText(`${aud.action} · ${aud.module} · ${aud.affectedRecord}`, 500),
          createdAt: serverTimestamp(),
        });
        pushedCount += 1;
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, audPath);
    }
  }

  return { pushedCount };
}

export async function pullCloudBundle(workspaceId: string): Promise<RemoteSyncBundle> {
  const bundle: RemoteSyncBundle = {
    staffProfiles: [],
    leaves: [],
    expenses: [],
    payments: [],
    summons: [],
    meetings: [],
    maintenance: [],
  };

  const wsPath = `workspaces/${workspaceId}`;
  try {
    const wsSnap = await getDoc(doc(db, 'workspaces', workspaceId));
    if (wsSnap.exists()) {
      const d = wsSnap.data();
      bundle.workspaceConfig = {
        id: String(d.id || workspaceId),
        firmName: String(d.firmName || 'Tibebe Mengistu Authorized Auditors'),
        currencyCode: String(d.currencyCode || 'ETB'),
        fiscalYear: String(d.fiscalYear || '2026'),
        employeeToEmployeeMessaging: Boolean(d.employeeToEmployeeMessaging),
        requireReceiptThresholdEtb: Number(d.requireReceiptThresholdEtb ?? 500),
        maintenanceMode: Boolean(d.maintenanceMode),
      };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, wsPath);
  }

  async function readCollectionDocs(sub: string) {
    const colPath = `workspaces/${workspaceId}/${sub}`;
    try {
      const q = query(collection(db, 'workspaces', workspaceId, sub), limit(BLUEPRINT_LIMITS.queryLimit));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data());
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, colPath);
    }
  }

  const [staffDocs, leaveDocs, expDocs, payDocs, sumDocs, mtgDocs, mntDocs] = await Promise.all([
    readCollectionDocs('staffProfiles'),
    readCollectionDocs('leaves'),
    readCollectionDocs('expenses'),
    readCollectionDocs('payments'),
    readCollectionDocs('summons'),
    readCollectionDocs('meetings'),
    readCollectionDocs('maintenance'),
  ]);

  bundle.staffProfiles = staffDocs.map((d) => ({
    id: String(d.id),
    username: String(d.username),
    fullName: String(d.fullName),
    role: d.role as UserRole,
    department: String(d.department),
    jobTitle: String(d.jobTitle),
    isActive: Boolean(d.isActive),
    isHiddenFromDirectory: Boolean(d.isHiddenFromDirectory),
    updatedAt: toIsoTimestamp(d.updatedAt),
  }));

  bundle.leaves = leaveDocs.map((d) => ({
    id: String(d.id),
    userId: String(d.userId),
    employeeName: String(d.employeeName),
    employeeTitle: String(d.employeeTitle),
    department: String(d.department),
    startDate: String(d.startDate),
    returnDate: String(d.returnDate),
    reason: String(d.reason),
    notes: String(d.notes ?? ''),
    status: d.status as 'pending' | 'approved' | 'rejected',
    reviewedBy: d.reviewedBy ? String(d.reviewedBy) : null,
    reviewedByName: d.reviewedByName ? String(d.reviewedByName) : null,
    reviewNotes: d.reviewNotes ? String(d.reviewNotes) : null,
    createdAt: toIsoTimestamp(d.createdAt),
    updatedAt: toIsoTimestamp(d.updatedAt),
  }));

  bundle.expenses = expDocs.map((d) => ({
    id: String(d.id),
    requesterId: String(d.requesterId),
    requesterName: String(d.requesterName),
    requesterRole: d.requesterRole as UserRole,
    description: String(d.description),
    category: String(d.category),
    requestedAmount: Number(d.requestedAmount),
    approvedAmount: typeof d.approvedAmount === 'number' ? d.approvedAmount : null,
    submissionDate: String(d.submissionDate),
    notes: String(d.notes ?? ''),
    status: d.status as ExpenseRequestRecord['status'],
    approvedBy: d.approvedBy ? String(d.approvedBy) : null,
    approvedByName: d.approvedByName ? String(d.approvedByName) : null,
    rejectionReason: d.rejectionReason ? String(d.rejectionReason) : null,
    createdAt: toIsoTimestamp(d.createdAt),
    updatedAt: toIsoTimestamp(d.updatedAt),
  }));

  bundle.payments = payDocs.map((d) => ({
    id: String(d.id),
    expenseId: String(d.expenseId),
    paidBy: String(d.paidBy),
    paidByName: String(d.paidByName),
    authorizedAmount: Number(d.authorizedAmount),
    actualAmountPaid: Number(d.actualAmountPaid),
    paymentDate: String(d.paymentDate),
    paymentMethod: String(d.paymentMethod),
    paymentReference: String(d.paymentReference ?? ''),
    receiptFileName: d.receiptFileName ? String(d.receiptFileName) : null,
    notes: String(d.notes ?? ''),
    verificationStatus: d.verificationStatus as PaymentRecord['verificationStatus'],
    discrepancyFlags: Array.isArray(d.discrepancyFlags)
      ? (d.discrepancyFlags as DiscrepancyFlag[])
      : [],
    verifiedBy: d.verifiedBy ? String(d.verifiedBy) : null,
    verifiedByName: d.verifiedByName ? String(d.verifiedByName) : null,
    verificationNotes: d.verificationNotes ? String(d.verificationNotes) : null,
    createdAt: toIsoTimestamp(d.createdAt),
    updatedAt: toIsoTimestamp(d.updatedAt),
  }));

  bundle.summons = sumDocs.map((d) => ({
    id: String(d.id),
    issuedBy: String(d.issuedBy),
    issuedByName: String(d.issuedByName),
    recipientId: String(d.recipientId),
    recipientName: String(d.recipientName),
    recipientRole: d.recipientRole as UserRole,
    reason: String(d.reason),
    message: String(d.message),
    status: d.status as SummonsRecord['status'],
    responseType: (d.responseType as 'none' | 'accepted' | 'request_10_min' | 'request_15_min') || 'none',
    responseNote: d.responseNote ? String(d.responseNote) : null,
    createdAt: toIsoTimestamp(d.createdAt),
    updatedAt: toIsoTimestamp(d.updatedAt),
  }));

  bundle.meetings = mtgDocs.map((d) => ({
    id: String(d.id),
    requesterId: String(d.requesterId),
    requesterName: String(d.requesterName),
    requesterRole: d.requesterRole as UserRole,
    reason: String(d.reason),
    explanation: String(d.explanation ?? ''),
    requestedDate: String(d.requestedDate),
    status: d.status as MeetingRequestRecord['status'],
    decisionNotes: d.decisionNotes ? String(d.decisionNotes) : null,
    decidedBy: d.decidedBy ? String(d.decidedBy) : null,
    decidedByName: d.decidedByName ? String(d.decidedByName) : null,
    createdAt: toIsoTimestamp(d.createdAt),
    updatedAt: toIsoTimestamp(d.updatedAt),
  }));

  bundle.maintenance = mntDocs.map((d) => ({
    id: String(d.id),
    submittedBy: String(d.submittedBy),
    submittedByName: String(d.submittedByName),
    category: String(d.category),
    itemDescription: String(d.itemDescription),
    estimatedCost: Number(d.estimatedCost),
    actualCost: typeof d.actualCost === 'number' ? d.actualCost : null,
    receiptAvailable: Boolean(d.receiptAvailable),
    receiptFileName: d.receiptFileName ? String(d.receiptFileName) : null,
    noReceiptReason: d.noReceiptReason ? String(d.noReceiptReason) : null,
    submissionDate: String(d.submissionDate),
    status: d.status as MaintenanceExpenseRecord['status'],
    reviewedBy: d.reviewedBy ? String(d.reviewedBy) : null,
    reviewedByName: d.reviewedByName ? String(d.reviewedByName) : null,
    reviewNotes: d.reviewNotes ? String(d.reviewNotes) : null,
    createdAt: toIsoTimestamp(d.createdAt),
    updatedAt: toIsoTimestamp(d.updatedAt),
  }));

  return bundle;
}

export function subscribeWorkspaceCloudSync(
  workspaceId: string,
  onRemoteChange: () => void
): () => void {
  const watchedCollections = ['leaves', 'expenses', 'payments', 'summons', 'meetings', 'maintenance'];
  let initialSkipsRemaining = watchedCollections.length;

  const unsubscribers = watchedCollections.map((sub) => {
    const colPath = `workspaces/${workspaceId}/${sub}`;
    const q = query(collection(db, 'workspaces', workspaceId, sub), limit(BLUEPRINT_LIMITS.queryLimit));
    return onSnapshot(
      q,
      () => {
        if (initialSkipsRemaining > 0) {
          initialSkipsRemaining -= 1;
          return;
        }
        onRemoteChange();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, colPath);
      }
    );
  });

  return () => {
    for (const unsub of unsubscribers) {
      unsub();
    }
  };
}
