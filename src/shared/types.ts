export type UserRole = 'principal' | 'tech_advisor' | 'receptionist' | 'employee';

export type NavModuleId =
  | 'overview'
  | 'communications'
  | 'employees'
  | 'leave_management'
  | 'expense_management'
  | 'payment_verification'
  | 'payment_processing'
  | 'expense_history'
  | 'summons'
  | 'meeting_requests'
  | 'technical_maintenance'
  | 'reports_analytics'
  | 'audit_trail'
  | 'system_admin'
  | 'database_admin'
  | 'integrations'
  | 'backups'
  | 'my_activity'
  | 'my_profile'
  | 'settings';

export type LeaveStatus = 'pending' | 'approved' | 'rejected';

export type ExpenseStatus =
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'awaiting_payment'
  | 'paid'
  | 'payment_verification_required';

export type PaymentVerificationStatus = 'verified' | 'flagged' | 'pending_review';

export type DiscrepancyFlag =
  | 'AMOUNT_DISCREPANCY'
  | 'MISSING_RECEIPT'
  | 'DUPLICATE_REFERENCE';

export type SummonsStatus =
  | 'pending'
  | 'accepted'
  | 'delayed_10m'
  | 'delayed_15m';

export type SummonsResponseType =
  | 'accepted'
  | 'request_10_min'
  | 'request_15_min';

export type MeetingStatus =
  | 'pending'
  | 'accepted'
  | 'rejected'
  | 'clarification_requested';

export interface UserRecord {
  id: string;
  username: string;
  email: string;
  fullName: string;
  role: UserRole;
  department: string;
  jobTitle: string;
  phone: string;
  avatarUrl: string | null;
  isActive: boolean;
  isHiddenFromDirectory: boolean;
  mustChangePassword: boolean;
  customPermissions: string[];
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

export interface AuthSession {
  token: string;
  user: UserRecord;
}

export interface ConversationSummary {
  id: string;
  type: 'direct' | 'oversight';
  title: string | null;
  participants: Array<{
    id: string;
    fullName: string;
    role: UserRole;
    jobTitle: string;
    avatarUrl: string | null;
    isOnline?: boolean;
  }>;
  lastMessage: {
    id: string;
    senderId: string;
    senderName: string;
    body: string;
    createdAt: string;
    hasAttachment: boolean;
  } | null;
  unreadCount: number;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  body: string;
  attachmentName: string | null;
  attachmentType: string | null;
  attachmentDataUrl: string | null;
  createdAt: string;
  readByUserIds: string[];
}

export interface LeaveRequestRecord {
  id: string;
  userId: string;
  employeeName: string;
  employeeTitle: string;
  department: string;
  startDate: string;
  returnDate: string;
  reason: string;
  notes: string;
  status: LeaveStatus;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewNotes: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface ExpenseAttachmentRecord {
  id: string;
  expenseId: string;
  fileName: string;
  fileType: string;
  fileDataUrl: string;
  uploadedBy: string;
  createdAt: string;
}

export interface ExpenseRequestRecord {
  id: string;
  requesterId: string;
  requesterName: string;
  requesterRole: UserRole;
  description: string;
  category: string;
  requestedAmount: number;
  approvedAmount: number | null;
  submissionDate: string;
  notes: string;
  status: ExpenseStatus;
  approvedBy: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  rejectionReason: string | null;
  attachments: ExpenseAttachmentRecord[];
  payment: PaymentRecord | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentRecord {
  id: string;
  expenseId: string;
  expenseDescription?: string;
  expenseCategory?: string;
  requesterName?: string;
  paidBy: string;
  paidByName: string;
  authorizedAmount: number;
  actualAmountPaid: number;
  paymentDate: string;
  paymentMethod: string;
  paymentReference: string;
  receiptFileName: string | null;
  receiptDataUrl: string | null;
  notes: string;
  verificationStatus: PaymentVerificationStatus;
  discrepancyFlags: DiscrepancyFlag[];
  verifiedBy: string | null;
  verifiedByName: string | null;
  verifiedAt: string | null;
  verificationNotes: string | null;
  createdAt: string;
}

export interface SummonsRecord {
  id: string;
  issuedBy: string;
  issuedByName: string;
  recipientId: string;
  recipientName: string;
  recipientRole: UserRole;
  batchId: string | null;
  reason: string;
  message: string;
  deadlineAt: string | null;
  status: SummonsStatus;
  createdAt: string;
  response: {
    id: string;
    responseType: SummonsResponseType;
    responseNote: string | null;
    respondedAt: string;
  } | null;
}

export interface MeetingRequestRecord {
  id: string;
  requesterId: string;
  requesterName: string;
  requesterRole: UserRole;
  reason: string;
  explanation: string;
  requestedDate: string;
  status: MeetingStatus;
  decisionNotes: string | null;
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export interface MaintenanceExpenseRecord {
  id: string;
  submittedBy: string;
  submittedByName: string;
  category: string;
  itemDescription: string;
  estimatedCost: number;
  actualCost: number | null;
  receiptAvailable: boolean;
  receiptFileName: string | null;
  receiptDataUrl: string | null;
  noReceiptReason: string | null;
  submissionDate: string;
  status: 'pending' | 'approved' | 'rejected' | 'completed';
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewNotes: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  category:
    | 'message'
    | 'summons'
    | 'leave'
    | 'expense'
    | 'payment'
    | 'meeting'
    | 'admin'
    | 'maintenance';
  title: string;
  message: string;
  relatedModule: NavModuleId;
  relatedId: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  userId: string;
  userName: string;
  userRole: string;
  action: string;
  module: string;
  affectedRecord: string;
  previousValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface NavItemConfig {
  id: NavModuleId;
  label: string;
}

export interface SyncWorkspaceConfigPayload {
  id: string;
  firmName: string;
  currencyCode: string;
  fiscalYear: string;
  employeeToEmployeeMessaging: boolean;
  requireReceiptThresholdEtb: number;
  maintenanceMode: boolean;
}

export interface LocalSyncExportBundle {
  config: Record<string, string>;
  users: UserRecord[];
  leaves: LeaveRequestRecord[];
  expenses: ExpenseRequestRecord[];
  payments: PaymentRecord[];
  summons: SummonsRecord[];
  meetings: MeetingRequestRecord[];
  maintenance: MaintenanceExpenseRecord[];
  auditLogs: AuditLogRecord[];
}

export interface RemoteSyncBundle {
  workspaceConfig?: SyncWorkspaceConfigPayload;
  staffProfiles: Array<{
    id: string;
    username: string;
    fullName: string;
    role: UserRole;
    department: string;
    jobTitle: string;
    isActive: boolean;
    isHiddenFromDirectory: boolean;
    updatedAt: string;
  }>;
  leaves: Array<{
    id: string;
    userId: string;
    employeeName: string;
    employeeTitle: string;
    department: string;
    startDate: string;
    returnDate: string;
    reason: string;
    notes: string;
    status: LeaveStatus;
    reviewedBy: string | null;
    reviewedByName: string | null;
    reviewNotes: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
  expenses: Array<{
    id: string;
    requesterId: string;
    requesterName: string;
    requesterRole: UserRole;
    description: string;
    category: string;
    requestedAmount: number;
    approvedAmount: number | null;
    submissionDate: string;
    notes: string;
    status: ExpenseStatus;
    approvedBy: string | null;
    approvedByName: string | null;
    rejectionReason: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
  payments: Array<{
    id: string;
    expenseId: string;
    paidBy: string;
    paidByName: string;
    authorizedAmount: number;
    actualAmountPaid: number;
    paymentDate: string;
    paymentMethod: string;
    paymentReference: string;
    receiptFileName: string | null;
    notes: string;
    verificationStatus: PaymentVerificationStatus;
    discrepancyFlags: DiscrepancyFlag[];
    verifiedBy: string | null;
    verifiedByName: string | null;
    verificationNotes: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
  summons: Array<{
    id: string;
    issuedBy: string;
    issuedByName: string;
    recipientId: string;
    recipientName: string;
    recipientRole: UserRole;
    reason: string;
    message: string;
    status: SummonsStatus;
    responseType: 'none' | SummonsResponseType;
    responseNote: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
  meetings: Array<{
    id: string;
    requesterId: string;
    requesterName: string;
    requesterRole: UserRole;
    reason: string;
    explanation: string;
    requestedDate: string;
    status: MeetingStatus;
    decisionNotes: string | null;
    decidedBy: string | null;
    decidedByName: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
  maintenance: Array<{
    id: string;
    submittedBy: string;
    submittedByName: string;
    category: string;
    itemDescription: string;
    estimatedCost: number;
    actualCost: number | null;
    receiptAvailable: boolean;
    receiptFileName: string | null;
    noReceiptReason: string | null;
    submissionDate: string;
    status: 'pending' | 'approved' | 'rejected' | 'completed';
    reviewedBy: string | null;
    reviewedByName: string | null;
    reviewNotes: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
}

