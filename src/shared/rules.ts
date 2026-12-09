import type {
  DiscrepancyFlag,
  ExpenseStatus,
  NavItemConfig,
  NavModuleId,
  PaymentVerificationStatus,
  SummonsResponseType,
  SummonsStatus,
  UserRecord,
  UserRole,
} from './types.ts';

export const ROLE_LABELS: Record<UserRole, string> = {
  principal: 'Principal',
  tech_advisor: 'Tech Advisor',
  receptionist: 'Receptionist',
  employee: 'Employee',
};

export const ROLE_NAVIGATION: Record<UserRole, NavItemConfig[]> = {
  principal: [
    { id: 'overview', label: 'Overview' },
    { id: 'communications', label: 'Communications' },
    { id: 'employees', label: 'Employees' },
    { id: 'leave_management', label: 'Leave Management' },
    { id: 'expense_management', label: 'Expense Management' },
    { id: 'payment_verification', label: 'Payment Verification' },
    { id: 'summons', label: 'Summons' },
    { id: 'meeting_requests', label: 'Meeting Requests' },
    { id: 'technical_maintenance', label: 'Tech Maintenance' },
    { id: 'reports_analytics', label: 'Reports & Analytics' },
    { id: 'audit_trail', label: 'Audit Trail' },
    { id: 'settings', label: 'Settings' },
  ],
  tech_advisor: [
    { id: 'overview', label: 'Super Admin Overview' },
    { id: 'communications', label: 'Communications' },
    { id: 'employees', label: 'Employees' },
    { id: 'leave_management', label: 'Leave Management' },
    { id: 'expense_management', label: 'Expense Management' },
    { id: 'payment_verification', label: 'Payment Verification' },
    { id: 'summons', label: 'Summons' },
    { id: 'meeting_requests', label: 'Meeting Requests' },
    { id: 'technical_maintenance', label: 'Technical Maintenance' },
    { id: 'reports_analytics', label: 'Reports & Analytics' },
    { id: 'audit_trail', label: 'Audit Trail' },
    { id: 'system_admin', label: 'System Administration' },
    { id: 'database_admin', label: 'Database Administration' },
    { id: 'integrations', label: 'Integrations' },
    { id: 'backups', label: 'Backups' },
    { id: 'settings', label: 'Settings' },
  ],
  receptionist: [
    { id: 'overview', label: 'Overview' },
    { id: 'communications', label: 'Communications' },
    { id: 'employees', label: 'Employee Directory' },
    { id: 'leave_management', label: 'Leave Requests' },
    { id: 'payment_processing', label: 'Payment Processing' },
    { id: 'expense_history', label: 'Expense History' },
    { id: 'summons', label: 'Summons' },
    { id: 'meeting_requests', label: 'Meeting Requests' },
    { id: 'settings', label: 'Settings' },
  ],
  employee: [
    { id: 'overview', label: 'Overview' },
    { id: 'communications', label: 'Communications' },
    { id: 'leave_management', label: 'My Leave Requests' },
    { id: 'summons', label: 'My Summons' },
    { id: 'meeting_requests', label: 'Meeting Requests' },
    { id: 'expense_history', label: 'My Expenses' },
    { id: 'my_activity', label: 'My Activity' },
    { id: 'my_profile', label: 'My Profile' },
    { id: 'settings', label: 'Settings' },
  ],
};

export function isAdminRole(role: UserRole): boolean {
  return role === 'principal' || role === 'tech_advisor';
}

export function canAccessModule(
  role: UserRole,
  moduleId: NavModuleId,
  customPermissions: string[] = []
): boolean {
  if (role === 'tech_advisor') {
    return true;
  }
  const nav = ROLE_NAVIGATION[role] ?? [];
  if (nav.some((item) => item.id === moduleId)) {
    return true;
  }
  return customPermissions.includes(`module:${moduleId}`);
}

export function filterVisibleDirectoryUsers(
  users: UserRecord[],
  viewerRole: UserRole,
  includeHiddenAdmin = false
): UserRecord[] {
  return users.filter((u) => {
    if (u.role === 'tech_advisor') {
      return true;
    }
    if (u.isHiddenFromDirectory) {
      return viewerRole === 'tech_advisor' && includeHiddenAdmin;
    }
    return true;
  });
}

export function canModifyUserAccount(
  actorRole: UserRole,
  actorId: string,
  targetUser: Pick<UserRecord, 'id' | 'role'>
): { allowed: boolean; reason?: string } {
  if (targetUser.role === 'tech_advisor' && actorRole !== 'tech_advisor') {
    return {
      allowed: false,
      reason: 'The Tech Advisor Super Administrator account is protected from modification by other roles.',
    };
  }
  if (!isAdminRole(actorRole)) {
    return {
      allowed: false,
      reason: 'Only administrators may manage user accounts.',
    };
  }
  if (actorId === targetUser.id && targetUser.role === 'tech_advisor') {
    // Prevent accidental self-deactivation or role downgrade in UI logic
    return { allowed: true };
  }
  return { allowed: true };
}

export function canDeleteOrDeactivateUser(
  actorRole: UserRole,
  actorId: string,
  targetUser: Pick<UserRecord, 'id' | 'role'>
): { allowed: boolean; reason?: string } {
  if (targetUser.role === 'tech_advisor') {
    return {
      allowed: false,
      reason: 'The Tech Advisor Super Administrator account cannot be deleted or deactivated.',
    };
  }
  if (actorId === targetUser.id) {
    return {
      allowed: false,
      reason: 'You cannot deactivate your own active administrator session.',
    };
  }
  if (!isAdminRole(actorRole)) {
    return {
      allowed: false,
      reason: 'Only administrators may deactivate or delete user accounts.',
    };
  }
  return { allowed: true };
}

export function formatETB(amount: number | null | undefined): string {
  const safe = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
  return `ETB ${safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export interface PaymentEvaluationResult {
  expenseStatus: ExpenseStatus;
  verificationStatus: PaymentVerificationStatus;
  discrepancyFlags: DiscrepancyFlag[];
}

export function evaluatePaymentSubmission(params: {
  authorizedAmount: number;
  actualAmountPaid: number;
  hasReceipt: boolean;
  existingReferenceCount: number;
}): PaymentEvaluationResult {
  const flags: DiscrepancyFlag[] = [];

  if (Math.abs(params.actualAmountPaid - params.authorizedAmount) > 0.01) {
    flags.push('AMOUNT_DISCREPANCY');
  }
  if (!params.hasReceipt) {
    flags.push('MISSING_RECEIPT');
  }
  if (params.existingReferenceCount > 0) {
    flags.push('DUPLICATE_REFERENCE');
  }

  if (flags.length > 0) {
    return {
      expenseStatus: 'payment_verification_required',
      verificationStatus: 'flagged',
      discrepancyFlags: flags,
    };
  }

  return {
    expenseStatus: 'paid',
    verificationStatus: 'verified',
    discrepancyFlags: [],
  };
}

export function canProcessPaymentForExpense(
  actorRole: UserRole,
  expenseStatus: ExpenseStatus
): { allowed: boolean; reason?: string } {
  if (actorRole !== 'receptionist' && actorRole !== 'tech_advisor' && actorRole !== 'principal') {
    return { allowed: false, reason: 'Only the Receptionist or an Administrator can record payments.' };
  }
  if (expenseStatus !== 'awaiting_payment') {
    if (expenseStatus === 'pending_approval') {
      return { allowed: false, reason: 'Expense must be authorized before payment can be processed.' };
    }
    if (expenseStatus === 'rejected') {
      return { allowed: false, reason: 'Rejected expenses cannot be paid.' };
    }
    if (expenseStatus === 'paid') {
      return { allowed: false, reason: 'This expense has already been marked as paid.' };
    }
    if (expenseStatus === 'payment_verification_required') {
      return { allowed: false, reason: 'This payment is already recorded and awaiting administrator verification.' };
    }
  }
  return { allowed: true };
}

export function canAuthorizeExpense(
  actorRole: UserRole,
  actorId: string,
  requesterId: string,
  currentStatus: ExpenseStatus
): { allowed: boolean; reason?: string } {
  if (!isAdminRole(actorRole)) {
    return {
      allowed: false,
      reason: 'Only the Principal or Tech Advisor may authorize expenses.',
    };
  }
  if (actorRole === 'receptionist' && actorId === requesterId) {
    return {
      allowed: false,
      reason: 'Receptionists cannot authorize their own expenses.',
    };
  }
  if (currentStatus !== 'pending_approval') {
    return {
      allowed: false,
      reason: 'Only pending expenses can be authorized or rejected.',
    };
  }
  return { allowed: true };
}

export function validateLeaveDates(startDate: string, returnDate: string): string | null {
  if (!startDate || !returnDate) {
    return 'Both start date and expected return date are required.';
  }
  const start = new Date(startDate);
  const end = new Date(returnDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return 'Please provide valid dates.';
  }
  if (end.getTime() < start.getTime()) {
    return 'Expected return date must be on or after the leave start date.';
  }
  return null;
}

export function getSummonsStatusFromResponse(response: SummonsResponseType): SummonsStatus {
  switch (response) {
    case 'accepted':
      return 'accepted';
    case 'request_10_min':
      return 'delayed_10m';
    case 'request_15_min':
      return 'delayed_15m';
  }
}

export function canMessageUser(params: {
  senderRole: UserRole;
  recipientRole: UserRole;
  employeeToEmployeeEnabled: boolean;
}): boolean {
  const { senderRole, recipientRole, employeeToEmployeeEnabled } = params;
  if (senderRole === 'tech_advisor' || recipientRole === 'tech_advisor') {
    return true;
  }
  if (senderRole === 'principal' || recipientRole === 'principal') {
    return true;
  }
  if (senderRole === 'receptionist' || recipientRole === 'receptionist') {
    return true;
  }
  if (senderRole === 'employee' && recipientRole === 'employee') {
    return employeeToEmployeeEnabled;
  }
  return false;
}
