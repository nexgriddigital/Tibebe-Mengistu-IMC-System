import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessModule,
  canAuthorizeExpense,
  canDeleteOrDeactivateUser,
  canMessageUser,
  canModifyUserAccount,
  canProcessPaymentForExpense,
  evaluatePaymentSubmission,
  filterVisibleDirectoryUsers,
  formatETB,
  getSummonsStatusFromResponse,
  validateLeaveDates,
} from './rules.ts';
import type { UserRecord } from './types.ts';

const baseUser = (overrides: Partial<UserRecord>): UserRecord => ({
  id: 'u-1',
  username: 'test_u',
  email: 'user@tmauditors.et',
  fullName: 'Test User',
  role: 'employee',
  department: 'Audit',
  jobTitle: 'Auditor',
  phone: '+251911000000',
  avatarUrl: null,
  isActive: true,
  isHiddenFromDirectory: false,
  mustChangePassword: false,
  customPermissions: [],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  lastLoginAt: null,
  ...overrides,
});

test('Tech Advisor is visible in firm directory and chat while protected from deletion or modification', () => {
  const users: UserRecord[] = [
    baseUser({ id: 'p1', username: 'Tibebe_M', role: 'principal', fullName: 'Tibebe Mengistu' }),
    baseUser({
      id: 'ta1',
      username: 'Amanueal_G',
      email: 'Amanuealhailu@gmail.com',
      role: 'tech_advisor',
      fullName: 'Amanueal Getahun',
      isHiddenFromDirectory: false,
    }),
    baseUser({ id: 'r1', username: 'Selamawit_B', role: 'receptionist', fullName: 'Selamawit' }),
    baseUser({ id: 'e1', username: 'Dawit_H', role: 'employee', fullName: 'Dawit' }),
  ];

  const forPrincipal = filterVisibleDirectoryUsers(users, 'principal');
  const forReceptionist = filterVisibleDirectoryUsers(users, 'receptionist');
  const forEmployee = filterVisibleDirectoryUsers(users, 'employee');
  const forTechAdmin = filterVisibleDirectoryUsers(users, 'tech_advisor', true);

  assert.equal(forPrincipal.some((u) => u.role === 'tech_advisor'), true);
  assert.equal(forReceptionist.some((u) => u.role === 'tech_advisor'), true);
  assert.equal(forEmployee.some((u) => u.role === 'tech_advisor'), true);
  assert.equal(forTechAdmin.some((u) => u.role === 'tech_advisor'), true);
  assert.equal(
    canMessageUser({ senderRole: 'employee', recipientRole: 'tech_advisor', employeeToEmployeeEnabled: false }),
    true
  );
  assert.equal(
    canMessageUser({ senderRole: 'receptionist', recipientRole: 'tech_advisor', employeeToEmployeeEnabled: false }),
    true
  );
});

test('Tech Advisor cannot be modified or deleted by Principal or ordinary roles', () => {
  const techUser = { id: 'ta1', role: 'tech_advisor' as const };
  assert.equal(canModifyUserAccount('principal', 'p1', techUser).allowed, false);
  assert.equal(canModifyUserAccount('employee', 'e1', techUser).allowed, false);
  assert.equal(canDeleteOrDeactivateUser('principal', 'p1', techUser).allowed, false);
  assert.equal(canDeleteOrDeactivateUser('tech_advisor', 'ta1', techUser).allowed, false);
  assert.equal(canModifyUserAccount('tech_advisor', 'ta1', { id: 'e1', role: 'employee' }).allowed, true);
  assert.equal(canDeleteOrDeactivateUser('principal', 'p1', { id: 'e1', role: 'employee' }).allowed, true);
});

test('Tech Advisor has unrestricted access to every module', () => {
  assert.equal(canAccessModule('tech_advisor', 'system_admin'), true);
  assert.equal(canAccessModule('tech_advisor', 'database_admin'), true);
  assert.equal(canAccessModule('tech_advisor', 'backups'), true);
  assert.equal(canAccessModule('principal', 'database_admin'), false);
  assert.equal(canAccessModule('receptionist', 'audit_trail'), false);
  assert.equal(canAccessModule('employee', 'payment_processing'), false);
});

test('Financial invariant: unauthorized expenses cannot be paid and approval never equals paid', () => {
  assert.equal(canProcessPaymentForExpense('receptionist', 'pending_approval').allowed, false);
  assert.equal(canProcessPaymentForExpense('receptionist', 'rejected').allowed, false);
  assert.equal(canProcessPaymentForExpense('receptionist', 'paid').allowed, false);
  assert.equal(canProcessPaymentForExpense('employee', 'awaiting_payment').allowed, false);
  assert.equal(canProcessPaymentForExpense('receptionist', 'awaiting_payment').allowed, true);

  assert.equal(canAuthorizeExpense('receptionist', 'r1', 'r1', 'pending_approval').allowed, false);
  assert.equal(canAuthorizeExpense('principal', 'p1', 'e1', 'pending_approval').allowed, true);
});

test('Payment verification flags discrepancies, missing receipts, and duplicate references', () => {
  const clean = evaluatePaymentSubmission({
    authorizedAmount: 10000,
    actualAmountPaid: 10000,
    hasReceipt: true,
    existingReferenceCount: 0,
  });
  assert.equal(clean.expenseStatus, 'paid');
  assert.equal(clean.verificationStatus, 'verified');
  assert.deepEqual(clean.discrepancyFlags, []);

  const mismatched = evaluatePaymentSubmission({
    authorizedAmount: 10000,
    actualAmountPaid: 10500,
    hasReceipt: true,
    existingReferenceCount: 0,
  });
  assert.equal(mismatched.expenseStatus, 'payment_verification_required');
  assert.equal(mismatched.verificationStatus, 'flagged');
  assert.deepEqual(mismatched.discrepancyFlags, ['AMOUNT_DISCREPANCY']);

  const missingReceiptAndDup = evaluatePaymentSubmission({
    authorizedAmount: 5000,
    actualAmountPaid: 5000,
    hasReceipt: false,
    existingReferenceCount: 1,
  });
  assert.equal(missingReceiptAndDup.expenseStatus, 'payment_verification_required');
  assert.deepEqual(missingReceiptAndDup.discrepancyFlags, [
    'MISSING_RECEIPT',
    'DUPLICATE_REFERENCE',
  ]);
});

test('ETB currency formatting uses Ethiopian Birr with two decimals', () => {
  assert.equal(formatETB(10000), 'ETB 10,000.00');
  assert.equal(formatETB(1250.5), 'ETB 1,250.50');
});

test('Leave date validation and summons responses work deterministically', () => {
  assert.equal(validateLeaveDates('2026-12-10', '2026-12-12'), null);
  assert.notEqual(validateLeaveDates('2026-12-12', '2026-12-10'), null);

  assert.equal(getSummonsStatusFromResponse('accepted'), 'accepted');
  assert.equal(getSummonsStatusFromResponse('request_10_min'), 'delayed_10m');
  assert.equal(getSummonsStatusFromResponse('request_15_min'), 'delayed_15m');
});

test('Communication permissions enforce employee-to-employee toggle while allowing admin/receptionist channels', () => {
  assert.equal(
    canMessageUser({
      senderRole: 'employee',
      recipientRole: 'employee',
      employeeToEmployeeEnabled: true,
    }),
    true
  );
  assert.equal(
    canMessageUser({
      senderRole: 'employee',
      recipientRole: 'employee',
      employeeToEmployeeEnabled: false,
    }),
    false
  );
  assert.equal(
    canMessageUser({
      senderRole: 'principal',
      recipientRole: 'employee',
      employeeToEmployeeEnabled: false,
    }),
    true
  );
  assert.equal(
    canMessageUser({
      senderRole: 'tech_advisor',
      recipientRole: 'receptionist',
      employeeToEmployeeEnabled: false,
    }),
    true
  );
});
