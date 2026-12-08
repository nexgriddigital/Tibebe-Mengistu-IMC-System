import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLUEPRINT_LIMITS,
  buildExpenseCloudDoc,
  buildLeaveCloudDoc,
  buildMaintenanceCloudDoc,
  buildPaymentCloudDoc,
  buildStaffCloudDoc,
  clampText,
  normalizeDateStr,
  sanitizeId,
  shouldSkipCloudUpdate,
} from './cloudSync.ts';
import type {
  ExpenseRequestRecord,
  LeaveRequestRecord,
  MaintenanceExpenseRecord,
  PaymentRecord,
  UserRecord,
} from '../shared/types.ts';

test('sanitizeId and normalizeDateStr strictly enforce blueprint patterns', () => {
  assert.equal(BLUEPRINT_LIMITS.idRegex.test(sanitizeId('exp/001$bad!id')), true);
  assert.equal(sanitizeId('a'.repeat(200)).length <= BLUEPRINT_LIMITS.maxIdLen, true);
  assert.equal(normalizeDateStr('2026-12-08T09:10:00Z'), '2026-12-08');
  assert.equal(BLUEPRINT_LIMITS.dateRegex.test(normalizeDateStr('invalid-date')), true);
  assert.equal(clampText('x'.repeat(500), 120).length, 120);
});

test('buildStaffCloudDoc strips PII (email, phone, credentials)', () => {
  const user: UserRecord = {
    id: 'usr_dawit',
    username: 'Dawit_H',
    email: 'dawit@tmauditors.et',
    fullName: 'Dawit Haile',
    role: 'employee',
    department: 'Statutory Audit',
    jobTitle: 'Senior Certified Auditor',
    phone: '+251 91 145 9012',
    avatarUrl: null,
    isActive: true,
    isHiddenFromDirectory: false,
    mustChangePassword: false,
    customPermissions: [],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    lastLoginAt: null,
  };
  const doc = buildStaffCloudDoc(user, 'uid_123', true);
  assert.equal('email' in doc, false);
  assert.equal('phone' in doc, false);
  assert.equal(doc.username, 'Dawit_H');
  assert.equal(doc.ownerUid, 'uid_123');
});

test('Cloud payload builders bound string sizes and array flags cleanly', () => {
  const leave: LeaveRequestRecord = {
    id: 'lv_001',
    userId: 'usr_dawit',
    employeeName: 'Dawit Haile',
    employeeTitle: 'Senior Auditor',
    department: 'Statutory Audit',
    startDate: '2026-12-14',
    returnDate: '2026-12-16',
    reason: 'ACCA Exam',
    notes: 'N'.repeat(1500),
    status: 'pending',
    reviewedBy: null,
    reviewedByName: null,
    reviewNotes: null,
    reviewedAt: null,
    createdAt: '2026-12-01T00:00:00Z',
  };
  const lDoc = buildLeaveCloudDoc(leave, 'uid_123', false);
  assert.equal((lDoc.notes as string).length, 1000);
  assert.equal('createdAt' in lDoc, false);

  const exp: ExpenseRequestRecord = {
    id: 'exp_001',
    requesterId: 'usr_dawit',
    requesterName: 'Dawit Haile',
    requesterRole: 'employee',
    description: 'Transport',
    category: 'Travel',
    requestedAmount: 5000,
    approvedAmount: 5000,
    submissionDate: '2026-12-01',
    notes: 'Field trip',
    status: 'awaiting_payment',
    approvedBy: 'usr_principal',
    approvedByName: 'Tibebe Mengistu',
    approvedAt: null,
    rejectionReason: null,
    attachments: [],
    payment: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  };
  const eDoc = buildExpenseCloudDoc(exp, 'uid_123', true);
  assert.equal(eDoc.requestedAmount, 5000);
  assert.equal('attachments' in eDoc, false);

  const pay: PaymentRecord = {
    id: 'pay_001',
    expenseId: 'exp_001',
    paidBy: 'usr_receptionist',
    paidByName: 'Selamawit Bekele',
    authorizedAmount: 5000,
    actualAmountPaid: 5200,
    paymentDate: '2026-12-02',
    paymentMethod: 'CBE Transfer',
    paymentReference: 'REF-1',
    receiptFileName: null,
    receiptDataUrl: 'data:image/png;base64,LARGE_BLOB',
    notes: '',
    verificationStatus: 'flagged',
    discrepancyFlags: ['AMOUNT_DISCREPANCY', 'MISSING_RECEIPT'],
    verifiedBy: null,
    verifiedByName: null,
    verifiedAt: null,
    verificationNotes: null,
    createdAt: '2026-12-02T00:00:00Z',
  };
  const pDoc = buildPaymentCloudDoc(pay, 'uid_123', true);
  assert.equal('receiptDataUrl' in pDoc, false);
  assert.deepEqual(pDoc.discrepancyFlags, ['AMOUNT_DISCREPANCY', 'MISSING_RECEIPT']);

  const mnt: MaintenanceExpenseRecord = {
    id: 'mnt_001',
    submittedBy: 'usr_tech_advisor',
    submittedByName: 'Amanueal Getahun',
    category: 'Hardware Replacement',
    itemDescription: '8 GB RAM',
    estimatedCost: 10000,
    actualCost: 10000,
    receiptAvailable: false,
    receiptFileName: null,
    receiptDataUrl: null,
    noReceiptReason: 'Urgent parts vendor',
    submissionDate: '2026-12-02',
    status: 'approved',
    reviewedBy: 'usr_principal',
    reviewedByName: 'Tibebe Mengistu',
    reviewNotes: null,
    reviewedAt: null,
    createdAt: '2026-12-02T00:00:00Z',
  };
  const mDoc = buildMaintenanceCloudDoc(mnt, 'uid_123', true);
  assert.equal(mDoc.estimatedCost, 10000);
  assert.equal(mDoc.receiptAvailable, false);
});

test('shouldSkipCloudUpdate skips unchanged records and protects non-admin terminal states', () => {
  const existing = { status: 'pending', notes: 'Wait', discrepancyFlags: ['MISSING_RECEIPT'] };
  const unchanged = { status: 'pending', notes: 'Wait', discrepancyFlags: ['MISSING_RECEIPT'] };
  const changed = { status: 'approved', notes: 'Wait', discrepancyFlags: ['MISSING_RECEIPT'] };

  assert.equal(
    shouldSkipCloudUpdate(existing, unchanged, ['status', 'notes', 'discrepancyFlags'], false),
    true
  );
  assert.equal(
    shouldSkipCloudUpdate(existing, changed, ['status', 'notes', 'discrepancyFlags'], false),
    false
  );
  assert.equal(
    shouldSkipCloudUpdate(
      { status: 'approved', notes: 'Done' },
      { status: 'pending', notes: 'Edit' },
      ['status', 'notes'],
      false,
      (ex) => ex.status === 'approved'
    ),
    true
  );
  assert.equal(
    shouldSkipCloudUpdate(
      { status: 'approved', notes: 'Done' },
      { status: 'pending', notes: 'Edit' },
      ['status', 'notes'],
      true,
      (ex) => ex.status === 'approved'
    ),
    false
  );
});

