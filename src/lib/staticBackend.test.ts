import test from 'node:test';
import assert from 'node:assert/strict';
import {
  apiFetch,
  isStaticModeActive,
  resetBackendModeForTests,
  setAuthToken,
} from './api.ts';
import {
  handleStaticApiRequest,
  resetStaticBackendForTests,
} from './staticBackend.ts';
import type {
  AuthSession,
  ExpenseRequestRecord,
  LeaveRequestRecord,
  LocalSyncExportBundle,
  SummonsRecord,
  UserRecord,
} from '../shared/types.ts';

function authHeaders(token: string): HeadersInit {
  return { Authorization: `Bearer ${token}` };
}

test('staticBackend authenticates Principal & hidden Tech Advisor using salted SHA-256 and rejects bad credentials', async () => {
  resetStaticBackendForTests();

  const status = await handleStaticApiRequest<{ needsSetup: boolean; firmName: string }>(
    '/api/auth/status'
  );
  assert.equal(status.needsSetup, false);
  assert.equal(status.firmName, 'Tibebe Mengistu Authorized Auditors');

  await assert.rejects(
    () =>
      handleStaticApiRequest('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: 'Tibebe_M', password: 'WrongPassword!' }),
      }),
    (err: { status?: number }) => err.status === 401
  );

  const principalSession = await handleStaticApiRequest<AuthSession>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'Tibebe_M', password: 'Tibebe@6027' }),
  });
  assert.equal(principalSession.user.role, 'principal');
  assert.ok(principalSession.token.startsWith('imc_static_'));

  // Principal directory must now include the Tech Advisor so leadership and staff can view and chat with him
  const principalDir = await handleStaticApiRequest<{ users: UserRecord[] }>('/api/users', {
    headers: authHeaders(principalSession.token),
  });
  assert.equal(
    principalDir.users.some((u) => u.role === 'tech_advisor' && u.username === 'Amanueal_G'),
    true
  );

  // Tech Advisor cannot be deleted, deactivated, or downgraded by Principal
  await assert.rejects(
    () =>
      handleStaticApiRequest('/api/users/usr_tech_advisor', {
        method: 'DELETE',
        headers: authHeaders(principalSession.token),
      }),
    (err: { status?: number }) => err.status === 403
  );
  await assert.rejects(
    () =>
      handleStaticApiRequest('/api/users/usr_tech_advisor', {
        method: 'PATCH',
        headers: authHeaders(principalSession.token),
        body: JSON.stringify({ isActive: false }),
      }),
    (err: { status?: number }) => err.status === 403
  );
  await assert.rejects(
    () =>
      handleStaticApiRequest('/api/users/usr_tech_advisor', {
        method: 'PATCH',
        headers: authHeaders(principalSession.token),
        body: JSON.stringify({ role: 'employee' }),
      }),
    (err: { status?: number }) => err.status === 403
  );

  // Principal can start a direct conversation with Tech Advisor
  const convWithTech = await handleStaticApiRequest<{ conversationId: string }>('/api/conversations', {
    method: 'POST',
    headers: authHeaders(principalSession.token),
    body: JSON.stringify({ recipientId: 'usr_tech_advisor' }),
  });
  assert.ok(convWithTech.conversationId);

  const techSession = await handleStaticApiRequest<AuthSession>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'Amanuealhailu@gmail.com', password: 'Amanueal8@eth' }),
  });
  assert.equal(techSession.user.role, 'tech_advisor');

  const techDir = await handleStaticApiRequest<{ users: UserRecord[] }>(
    '/api/users?includeHidden=1',
    { headers: authHeaders(techSession.token) }
  );
  assert.equal(
    techDir.users.some((u) => u.username === 'Amanueal_G'),
    true
  );

  // Even Tech Advisor cannot delete himself
  await assert.rejects(
    () =>
      handleStaticApiRequest('/api/users/usr_tech_advisor', {
        method: 'DELETE',
        headers: authHeaders(techSession.token),
      }),
    (err: { status?: number }) => err.status === 403
  );

  // Non-super-admin staff account can be permanently removed and is absent after deletion
  const deleted = await handleStaticApiRequest<{ ok: boolean; removedUserId: string }>(
    '/api/users/usr_yohannes',
    {
      method: 'DELETE',
      headers: authHeaders(principalSession.token),
    }
  );
  assert.equal(deleted.ok, true);
  assert.equal(deleted.removedUserId, 'usr_yohannes');

  const dirAfterRemove = await handleStaticApiRequest<{ users: UserRecord[] }>('/api/users', {
    headers: authHeaders(principalSession.token),
  });
  assert.equal(
    dirAfterRemove.users.some((u) => u.id === 'usr_yohannes'),
    false
  );
});

test('staticBackend enforces leave, expense -> awaiting_payment -> payment discrepancy, summons, and cloud sync import/export', async () => {
  resetStaticBackendForTests();

  const principal = await handleStaticApiRequest<AuthSession>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'Tibebe_M', password: 'Tibebe@6027' }),
  });

  // Reset Dawit & Selamawit passwords so they can sign in and participate
  await handleStaticApiRequest('/api/users/usr_dawit/reset-password', {
    method: 'POST',
    headers: authHeaders(principal.token),
    body: JSON.stringify({ newPassword: 'StaffTest#2026' }),
  });
  await handleStaticApiRequest('/api/users/usr_receptionist/reset-password', {
    method: 'POST',
    headers: authHeaders(principal.token),
    body: JSON.stringify({ newPassword: 'RecepTest#2026' }),
  });

  const dawit = await handleStaticApiRequest<AuthSession>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'Dawit_H', password: 'StaffTest#2026' }),
  });
  const receptionist = await handleStaticApiRequest<AuthSession>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'Selamawit_B', password: 'RecepTest#2026' }),
  });

  // 1. Leave request -> Principal decision
  const createdLeave = await handleStaticApiRequest<{ leave: LeaveRequestRecord }>('/api/leaves', {
    method: 'POST',
    headers: authHeaders(dawit.token),
    body: JSON.stringify({
      startDate: '2026-12-20',
      returnDate: '2026-12-22',
      reason: 'Field Engagement Wrap-Up Leave',
      notes: 'All audit schedules signed.',
    }),
  });
  assert.equal(createdLeave.leave.status, 'pending');

  const decidedLeave = await handleStaticApiRequest<{ leave: LeaveRequestRecord }>(
    `/api/leaves/${createdLeave.leave.id}/decision`,
    {
      method: 'PATCH',
      headers: authHeaders(principal.token),
      body: JSON.stringify({ status: 'approved', reviewNotes: 'Enjoy rest.' }),
    }
  );
  assert.equal(decidedLeave.leave.status, 'approved');

  // 2. Expense submit -> Authorize -> Pay with discrepancy -> Verify
  const createdExp = await handleStaticApiRequest<{ expense: ExpenseRequestRecord }>(
    '/api/expenses',
    {
      method: 'POST',
      headers: authHeaders(dawit.token),
      body: JSON.stringify({
        description: 'Regional Audit Registry Copy Fee',
        category: 'Audit Reference & Compliance',
        requestedAmount: 5000,
      }),
    }
  );
  assert.equal(createdExp.expense.status, 'pending_approval');

  const authorizedExp = await handleStaticApiRequest<{ expense: ExpenseRequestRecord }>(
    `/api/expenses/${createdExp.expense.id}/authorize`,
    {
      method: 'PATCH',
      headers: authHeaders(principal.token),
      body: JSON.stringify({ decision: 'approve', approvedAmount: 4800 }),
    }
  );
  assert.equal(authorizedExp.expense.status, 'awaiting_payment');

  const payRes = await handleStaticApiRequest<{
    expenseStatus: string;
    verificationStatus: string;
    discrepancyFlags: string[];
    payment: { id: string };
  }>(`/api/expenses/${createdExp.expense.id}/pay`, {
    method: 'POST',
    headers: authHeaders(receptionist.token),
    body: JSON.stringify({
      actualAmountPaid: 5000,
      paymentDate: '2026-12-08',
      paymentMethod: 'Bank Transfer (CBE)',
      paymentReference: 'CBE-STATIC-901',
      receiptFileName: null,
      receiptDataUrl: null,
    }),
  });
  assert.equal(payRes.expenseStatus, 'payment_verification_required');
  assert.equal(payRes.verificationStatus, 'flagged');
  assert.deepEqual(payRes.discrepancyFlags, ['AMOUNT_DISCREPANCY', 'MISSING_RECEIPT']);

  await handleStaticApiRequest(`/api/payments/${payRes.payment.id}/verify`, {
    method: 'PATCH',
    headers: authHeaders(principal.token),
    body: JSON.stringify({ decision: 'verify', verificationNotes: 'Verified with receipt copy.' }),
  });

  // 3. Summons response
  const sumList = await handleStaticApiRequest<{ summons: SummonsRecord[] }>('/api/summons', {
    headers: authHeaders(dawit.token),
  });
  const pendingSum = sumList.summons.find((s) => s.status === 'pending');
  assert.ok(pendingSum);
  const sumResp = await handleStaticApiRequest<{ summons: SummonsRecord }>(
    `/api/summons/${pendingSum.id}/respond`,
    {
      method: 'POST',
      headers: authHeaders(dawit.token),
      body: JSON.stringify({ responseType: 'request_10_min', responseNote: 'Printing working papers.' }),
    }
  );
  assert.equal(sumResp.summons.status, 'delayed_10m');

  // 4. Cloud Sync export/import round-trip
  const exported = await handleStaticApiRequest<LocalSyncExportBundle>('/api/sync/export', {
    headers: authHeaders(principal.token),
  });
  assert.equal(
    exported.expenses.some((e) => e.id === createdExp.expense.id && e.status === 'paid'),
    true
  );

  const imported = await handleStaticApiRequest<{ appliedCount: number }>('/api/sync/import', {
    method: 'POST',
    headers: authHeaders(principal.token),
    body: JSON.stringify({
      staffProfiles: [],
      leaves: [
        {
          id: 'lv_cloud_remote_1',
          userId: 'usr_dawit',
          employeeName: 'Dawit Haile',
          employeeTitle: 'Senior Certified Auditor',
          department: 'Statutory Audit',
          startDate: '2026-12-28',
          returnDate: '2026-12-29',
          reason: 'Cloud Synced Leave',
          notes: '',
          status: 'pending',
          reviewedBy: null,
          reviewedByName: null,
          reviewNotes: null,
          createdAt: '2026-12-08T10:00:00.000Z',
          updatedAt: '2026-12-08T10:00:00.000Z',
        },
      ],
      expenses: [],
      payments: [],
      summons: [],
      meetings: [],
      maintenance: [],
    }),
  });
  assert.equal(imported.appliedCount, 1);
});

test('apiFetch automatically switches to static mode when static host returns HTML 404 on /api/auth/status', async () => {
  resetBackendModeForTests();
  resetStaticBackendForTests();

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('<!DOCTYPE html><html><body>Not Found</body></html>', {
      status: 404,
      headers: { 'content-type': 'text/html' },
    })) as typeof fetch;

  try {
    const status = await apiFetch<{ needsSetup: boolean; firmName: string }>('/api/auth/status');
    assert.equal(isStaticModeActive(), true);
    assert.equal(status.firmName, 'Tibebe Mengistu Authorized Auditors');

    const session = await apiFetch<AuthSession>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'Tibebe_M', password: 'Tibebe@6027' }),
    });
    setAuthToken(session.token);
    const overview = await apiFetch<{ stats: { totalEmployees: number } }>('/api/dashboard/overview');
    assert.ok(overview.stats.totalEmployees >= 6);
  } finally {
    globalThis.fetch = originalFetch;
    resetBackendModeForTests();
  }
});
