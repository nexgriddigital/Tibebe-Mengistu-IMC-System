import {
  canAuthorizeExpense,
  canDeleteOrDeactivateUser,
  canMessageUser,
  canModifyUserAccount,
  canProcessPaymentForExpense,
  evaluatePaymentSubmission,
  filterVisibleDirectoryUsers,
  getSummonsStatusFromResponse,
  isAdminRole,
  validateLeaveDates,
} from '../shared/rules.ts';
import type {
  AuditLogRecord,
  AuthSession,
  ChatMessage,
  DiscrepancyFlag,
  ExpenseRequestRecord,
  LeaveRequestRecord,
  LocalSyncExportBundle,
  MaintenanceExpenseRecord,
  MeetingRequestRecord,
  NavModuleId,
  NotificationRecord,
  PaymentRecord,
  RemoteSyncBundle,
  SummonsRecord,
  SummonsResponseType,
  UserRecord,
  UserRole,
} from '../shared/types.ts';

export const STATIC_STORE_STORAGE_KEY = 'tm_imc_static_store_v1';
const STATIC_IDLE_TIMEOUT_MS = 60 * 60 * 1000;

export class StaticHttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

interface StoredUser extends UserRecord {
  passwordHash: string;
  passwordSalt: string;
}

interface StoredConversation {
  id: string;
  type: 'direct' | 'oversight';
  title: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  participants: Array<{ userId: string; lastReadAt: string | null }>;
}

interface StoredBackup {
  id: string;
  backupName: string;
  recordCounts: Record<string, number>;
  createdByName: string;
  createdAt: string;
  snapshotJson: string;
}

interface StaticStore {
  config: Record<string, string>;
  users: StoredUser[];
  leaves: LeaveRequestRecord[];
  expenses: ExpenseRequestRecord[];
  payments: PaymentRecord[];
  summons: SummonsRecord[];
  meetings: MeetingRequestRecord[];
  maintenance: MaintenanceExpenseRecord[];
  conversations: StoredConversation[];
  messages: ChatMessage[];
  notifications: NotificationRecord[];
  auditLogs: AuditLogRecord[];
  backups: StoredBackup[];
  deletedUserIds?: string[];
}

interface SessionEntry {
  userId: string;
  lastActiveAt: number;
}

const activeSessions = new Map<string, SessionEntry>();
const mutationListeners = new Set<(moduleName: string) => void>();

let fallbackMemoryStorage: string | null = null;

function readRawStorage(): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(STATIC_STORE_STORAGE_KEY);
    }
  } catch {
    // Fallback below
  }
  return fallbackMemoryStorage;
}

function writeRawStorage(raw: string): void {
  fallbackMemoryStorage = raw;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STATIC_STORE_STORAGE_KEY, raw);
    }
  } catch {
    // Ignore quota/storage errors
  }
}

function notifyMutation(moduleName: string): void {
  for (const listener of mutationListeners) {
    try {
      listener(moduleName);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function subscribeStaticMutations(listener: (moduleName: string) => void): () => void {
  mutationListeners.add(listener);
  return () => {
    mutationListeners.delete(listener);
  };
}

export function resetStaticBackendForTests(): void {
  activeSessions.clear();
  fallbackMemoryStorage = null;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(STATIC_STORE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function createId(prefix: string): string {
  const raw =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(16).slice(2, 14).padEnd(12, '0');
  return `${prefix}_${raw}`;
}

function randomHex(byteCount = 12): string {
  const bytes = new Uint8Array(byteCount);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(input: string): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    const encoded = new TextEncoder().encode(input);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  throw new Error('Web Crypto SHA-256 digest is required for authentication.');
}

async function hashPassword(password: string, salt?: string): Promise<{ hash: string; salt: string }> {
  const resolvedSalt = salt || randomHex(8);
  const hash = await sha256Hex(`${resolvedSalt}:${password}`);
  return { hash, salt: resolvedSalt };
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function verifyPassword(password: string, salt: string, expectedHash: string): Promise<boolean> {
  if (!salt || !expectedHash) return false;
  const { hash } = await hashPassword(password, salt);
  return constantTimeEqual(hash, expectedHash);
}

function createInitialStore(): StaticStore {
  const now = new Date();
  const daysAgo = (d: number, hours = 9): string => {
    const dt = new Date(now.getTime() - d * 86400000);
    dt.setHours(hours, 15, 0, 0);
    return dt.toISOString();
  };

  const sampleReceiptSvg =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300">
        <rect width="480" height="300" fill="#f8fafc" stroke="#cbd5e1"/>
        <rect x="0" y="0" width="480" height="52" fill="#064e3b"/>
        <text x="24" y="32" fill="#ffffff" font-family="sans-serif" font-size="16" font-weight="bold">CBE BANK TRANSFER VOUCHER</text>
        <text x="24" y="88" fill="#0f172a" font-family="monospace" font-size="13">Ref: CBE-TXN-2026-88412</text>
        <text x="24" y="116" fill="#0f172a" font-family="monospace" font-size="13">Payee: Dawit Haile (Field Audit)</text>
        <text x="24" y="144" fill="#0f172a" font-family="monospace" font-size="13">Amount: ETB 18,500.00</text>
        <text x="24" y="172" fill="#047857" font-family="monospace" font-size="13">Status: SETTLED</text>
        <line x1="24" y1="210" x2="456" y2="210" stroke="#e2e8f0"/>
        <text x="24" y="242" fill="#64748b" font-family="sans-serif" font-size="11">Tibebe Mengistu Authorized Auditors — Treasury Copy</text>
      </svg>`
    );

  // Salted SHA-256 digests only (never plaintext passwords)
  const users: StoredUser[] = [
    {
      id: 'usr_principal',
      username: 'Tibebe_M',
      email: 'principal@tmauditors.et',
      fullName: 'Tibebe Mengistu',
      role: 'principal',
      department: 'Executive Office',
      jobTitle: 'Managing Partner & Principal',
      phone: '+251 91 120 4400',
      avatarUrl: './src/assets/images/avatar_principal_tibebe_1796663036269.jpg',
      passwordSalt: 'b8f3c1e7429d4a60',
      passwordHash: 'cde80a4b060ab28e467fbe9634b027f178b378116f436587a6a19c07fdef84a6',
      isActive: true,
      isHiddenFromDirectory: false,
      mustChangePassword: false,
      customPermissions: [],
      createdAt: daysAgo(90),
      updatedAt: daysAgo(1),
      lastLoginAt: null,
    },
    {
      id: 'usr_tech_advisor',
      username: 'Amanueal_G',
      email: 'Amanuealhailu@gmail.com',
      fullName: 'Amanueal Getahun',
      role: 'tech_advisor',
      department: 'Systems & Security',
      jobTitle: 'Chief Technology Advisor',
      phone: '+251 91 199 8800',
      avatarUrl: null,
      passwordSalt: '91d4a7c258e34f19',
      passwordHash: '4edc8dfeb289dfee9acab930868a97f8ced554af934c4cf329d431352e13a974',
      isActive: true,
      isHiddenFromDirectory: false,
      mustChangePassword: false,
      customPermissions: ['*'],
      createdAt: daysAgo(90),
      updatedAt: daysAgo(1),
      lastLoginAt: null,
    },
    {
      id: 'usr_receptionist',
      username: 'Selamawit_B',
      email: 'selamawit@tmauditors.et',
      fullName: 'Selamawit Bekele',
      role: 'receptionist',
      department: 'Administration & Treasury',
      jobTitle: 'Executive Receptionist & Payment Officer',
      phone: '+251 91 134 7721',
      avatarUrl: './src/assets/images/avatar_receptionist_selamawit_1796663036588.jpg',
      passwordSalt: '',
      passwordHash: '',
      isActive: true,
      isHiddenFromDirectory: false,
      mustChangePassword: false,
      customPermissions: [],
      createdAt: daysAgo(75),
      updatedAt: daysAgo(2),
      lastLoginAt: null,
    },
    {
      id: 'usr_dawit',
      username: 'Dawit_H',
      email: 'dawit@tmauditors.et',
      fullName: 'Dawit Haile',
      role: 'employee',
      department: 'Statutory Audit',
      jobTitle: 'Senior Certified Auditor',
      phone: '+251 91 145 9012',
      avatarUrl: './src/assets/images/avatar_auditor_dawit_1796663036113.jpg',
      passwordSalt: '',
      passwordHash: '',
      isActive: true,
      isHiddenFromDirectory: false,
      mustChangePassword: false,
      customPermissions: [],
      createdAt: daysAgo(60),
      updatedAt: daysAgo(3),
      lastLoginAt: null,
    },
    {
      id: 'usr_mekdes',
      username: 'Mekdes_G',
      email: 'mekdes@tmauditors.et',
      fullName: 'Mekdes Girma',
      role: 'employee',
      department: 'Tax & Regulatory Assurance',
      jobTitle: 'Senior Tax Auditor',
      phone: '+251 91 178 3340',
      avatarUrl: './src/assets/images/avatar_auditor_mekdes_1796663035789.jpg',
      passwordSalt: '',
      passwordHash: '',
      isActive: true,
      isHiddenFromDirectory: false,
      mustChangePassword: false,
      customPermissions: [],
      createdAt: daysAgo(55),
      updatedAt: daysAgo(2),
      lastLoginAt: null,
    },
    {
      id: 'usr_yohannes',
      username: 'Yohannes_A',
      email: 'yohannes@tmauditors.et',
      fullName: 'Yohannes Alemu',
      role: 'employee',
      department: 'Statutory Audit',
      jobTitle: 'Audit Associate',
      phone: '+251 91 205 6611',
      avatarUrl: null,
      passwordSalt: '',
      passwordHash: '',
      isActive: true,
      isHiddenFromDirectory: false,
      mustChangePassword: false,
      customPermissions: [],
      createdAt: daysAgo(40),
      updatedAt: daysAgo(4),
      lastLoginAt: null,
    },
    {
      id: 'usr_tigist',
      username: 'Tigist_K',
      email: 'tigist@tmauditors.et',
      fullName: 'Tigist Kebede',
      role: 'employee',
      department: 'Forensic & Risk Advisory',
      jobTitle: 'Forensic Audit Analyst',
      phone: '+251 91 219 4508',
      avatarUrl: null,
      passwordSalt: '',
      passwordHash: '',
      isActive: true,
      isHiddenFromDirectory: false,
      mustChangePassword: false,
      customPermissions: [],
      createdAt: daysAgo(32),
      updatedAt: daysAgo(1),
      lastLoginAt: null,
    },
  ];

  const payments: PaymentRecord[] = [
    {
      id: 'pay_001',
      expenseId: 'exp_001',
      expenseDescription: 'Client Field Audit Transport — Bole & Hawassa Engagement',
      expenseCategory: 'Field Travel & Per Diem',
      requesterName: 'Dawit Haile',
      paidBy: 'usr_receptionist',
      paidByName: 'Selamawit Bekele',
      authorizedAmount: 18500,
      actualAmountPaid: 18500,
      paymentDate: '2026-11-22',
      paymentMethod: 'Bank Transfer (CBE)',
      paymentReference: 'CBE-TXN-2026-88412',
      receiptFileName: 'cbe_voucher_88412.svg',
      receiptDataUrl: sampleReceiptSvg,
      notes: 'Disbursed via Commercial Bank of Ethiopia corporate account.',
      verificationStatus: 'verified',
      discrepancyFlags: [],
      verifiedBy: 'usr_principal',
      verifiedByName: 'Tibebe Mengistu',
      verifiedAt: daysAgo(14, 10),
      verificationNotes: 'Receipt verified against bank statement.',
      createdAt: daysAgo(15, 16),
    },
    {
      id: 'pay_002',
      expenseId: 'exp_003',
      expenseDescription: 'Executive Boardroom Stationery & Audit Seal Supplies',
      expenseCategory: 'Office & Stationery',
      requesterName: 'Selamawit Bekele',
      paidBy: 'usr_receptionist',
      paidByName: 'Selamawit Bekele',
      authorizedAmount: 4000,
      actualAmountPaid: 4350,
      paymentDate: '2026-12-01',
      paymentMethod: 'Petty Cash',
      paymentReference: 'PC-2026-119',
      receiptFileName: null,
      receiptDataUrl: null,
      notes: 'Vendor charged delivery surcharge; receipt pending from supplier.',
      verificationStatus: 'flagged',
      discrepancyFlags: ['AMOUNT_DISCREPANCY', 'MISSING_RECEIPT'],
      verifiedBy: null,
      verifiedByName: null,
      verifiedAt: null,
      verificationNotes: null,
      createdAt: daysAgo(6, 15),
    },
  ];

  const expenses: ExpenseRequestRecord[] = [
    {
      id: 'exp_001',
      requesterId: 'usr_dawit',
      requesterName: 'Dawit Haile',
      requesterRole: 'employee',
      description: 'Client Field Audit Transport — Bole & Hawassa Engagement',
      category: 'Field Travel & Per Diem',
      requestedAmount: 18500,
      approvedAmount: 18500,
      submissionDate: '2026-11-19',
      notes: 'Round-trip transport and field audit accommodation.',
      status: 'paid',
      approvedBy: 'usr_principal',
      approvedByName: 'Tibebe Mengistu',
      approvedAt: daysAgo(16, 11),
      rejectionReason: null,
      attachments: [],
      payment: payments[0],
      createdAt: daysAgo(18, 9),
      updatedAt: daysAgo(15, 16),
    },
    {
      id: 'exp_002',
      requesterId: 'usr_mekdes',
      requesterName: 'Mekdes Girma',
      requesterRole: 'employee',
      description: 'Ethiopian Revenues & Customs Statutory Reference Compendium',
      category: 'Audit Reference & Compliance',
      requestedAmount: 7400,
      approvedAmount: 7400,
      submissionDate: '2026-12-03',
      notes: 'Updated 2026 tax proclamation bound volumes for audit library.',
      status: 'awaiting_payment',
      approvedBy: 'usr_principal',
      approvedByName: 'Tibebe Mengistu',
      approvedAt: daysAgo(2, 13),
      rejectionReason: null,
      attachments: [],
      payment: null,
      createdAt: daysAgo(4, 10),
      updatedAt: daysAgo(2, 13),
    },
    {
      id: 'exp_003',
      requesterId: 'usr_receptionist',
      requesterName: 'Selamawit Bekele',
      requesterRole: 'receptionist',
      description: 'Executive Boardroom Stationery & Audit Seal Supplies',
      category: 'Office & Stationery',
      requestedAmount: 4200,
      approvedAmount: 4000,
      submissionDate: '2026-11-28',
      notes: 'Official audit binding covers, archival folders, and firm seals.',
      status: 'payment_verification_required',
      approvedBy: 'usr_principal',
      approvedByName: 'Tibebe Mengistu',
      approvedAt: daysAgo(8, 10),
      rejectionReason: null,
      attachments: [],
      payment: payments[1],
      createdAt: daysAgo(9, 14),
      updatedAt: daysAgo(6, 15),
    },
    {
      id: 'exp_004',
      requesterId: 'usr_tigist',
      requesterName: 'Tigist Kebede',
      requesterRole: 'employee',
      description: 'Forensic Data Extraction Software License Renewal',
      category: 'Audit Software & Tools',
      requestedAmount: 24500,
      approvedAmount: null,
      submissionDate: '2026-12-06',
      notes: 'Annual seat license for forensic ledger sampling.',
      status: 'pending_approval',
      approvedBy: null,
      approvedByName: null,
      approvedAt: null,
      rejectionReason: null,
      attachments: [],
      payment: null,
      createdAt: daysAgo(1, 11),
      updatedAt: daysAgo(1, 11),
    },
    {
      id: 'exp_005',
      requesterId: 'usr_yohannes',
      requesterName: 'Yohannes Alemu',
      requesterRole: 'employee',
      description: 'External Catering for Internal Team Workshop',
      category: 'Staff & Hospitality',
      requestedAmount: 11200,
      approvedAmount: null,
      submissionDate: '2026-11-12',
      notes: 'Half-day team lunch request.',
      status: 'rejected',
      approvedBy: 'usr_principal',
      approvedByName: 'Tibebe Mengistu',
      approvedAt: daysAgo(24, 15),
      rejectionReason: 'Exceeds standard internal workshop hospitality cap; resubmit under approved vendor.',
      attachments: [],
      payment: null,
      createdAt: daysAgo(25, 11),
      updatedAt: daysAgo(24, 15),
    },
  ];

  const leaves: LeaveRequestRecord[] = [
    {
      id: 'lv_001',
      userId: 'usr_dawit',
      employeeName: 'Dawit Haile',
      employeeTitle: 'Senior Certified Auditor',
      department: 'Statutory Audit',
      startDate: '2026-12-14',
      returnDate: '2026-12-16',
      reason: 'Professional Certification Exam (ACCA)',
      notes: 'Sitting final Strategic Business Reporting exam in Addis Ababa.',
      status: 'pending',
      reviewedBy: null,
      reviewedByName: null,
      reviewNotes: null,
      reviewedAt: null,
      createdAt: daysAgo(1, 10),
    },
    {
      id: 'lv_002',
      userId: 'usr_mekdes',
      employeeName: 'Mekdes Girma',
      employeeTitle: 'Senior Tax Auditor',
      department: 'Tax & Regulatory Assurance',
      startDate: '2026-12-01',
      returnDate: '2026-12-03',
      reason: 'Annual Leave',
      notes: 'Family travel out of city; client audit files handed over to Dawit.',
      status: 'approved',
      reviewedBy: 'usr_principal',
      reviewedByName: 'Tibebe Mengistu',
      reviewNotes: 'Approved. Ensure tax filing checklist is synced prior to departure.',
      reviewedAt: daysAgo(7, 14),
      createdAt: daysAgo(9, 11),
    },
    {
      id: 'lv_003',
      userId: 'usr_yohannes',
      employeeName: 'Yohannes Alemu',
      employeeTitle: 'Audit Associate',
      department: 'Statutory Audit',
      startDate: '2026-11-22',
      returnDate: '2026-11-24',
      reason: 'Medical Appointment',
      notes: 'Scheduled specialist follow-up.',
      status: 'approved',
      reviewedBy: 'usr_principal',
      reviewedByName: 'Tibebe Mengistu',
      reviewNotes: 'Approved.',
      reviewedAt: daysAgo(16, 9),
      createdAt: daysAgo(17, 15),
    },
    {
      id: 'lv_004',
      userId: 'usr_tigist',
      employeeName: 'Tigist Kebede',
      employeeTitle: 'Forensic Audit Analyst',
      department: 'Forensic & Risk Advisory',
      startDate: '2026-11-18',
      returnDate: '2026-11-20',
      reason: 'Personal Leave',
      notes: 'Requested during peak statutory closing week.',
      status: 'rejected',
      reviewedBy: 'usr_principal',
      reviewedByName: 'Tibebe Mengistu',
      reviewNotes: 'Deferred until Q4 client audit engagement sign-off completes.',
      reviewedAt: daysAgo(20, 16),
      createdAt: daysAgo(21, 10),
    },
  ];

  const summons: SummonsRecord[] = [
    {
      id: 'sum_001',
      issuedBy: 'usr_principal',
      issuedByName: 'Tibebe Mengistu',
      recipientId: 'usr_dawit',
      recipientName: 'Dawit Haile',
      recipientRole: 'employee',
      batchId: null,
      reason: 'Statutory Audit File Sign-Off',
      message: 'Please bring the Awash Manufacturing working papers to the Principal office.',
      deadlineAt: daysAgo(0, 14),
      status: 'pending',
      createdAt: daysAgo(0, 8),
      response: null,
    },
    {
      id: 'sum_002',
      issuedBy: 'usr_principal',
      issuedByName: 'Tibebe Mengistu',
      recipientId: 'usr_receptionist',
      recipientName: 'Selamawit Bekele',
      recipientRole: 'receptionist',
      batchId: null,
      reason: 'Monthly Petty Cash Reconciliation',
      message: 'Review outstanding payment vouchers and bank transfer confirmations.',
      deadlineAt: daysAgo(2, 16),
      status: 'accepted',
      createdAt: daysAgo(2, 11),
      response: {
        id: 'sres_001',
        responseType: 'accepted',
        responseNote: 'On my way with the petty cash ledger.',
        respondedAt: daysAgo(2, 11),
      },
    },
  ];

  const meetings: MeetingRequestRecord[] = [
    {
      id: 'mtg_001',
      requesterId: 'usr_mekdes',
      requesterName: 'Mekdes Girma',
      requesterRole: 'employee',
      reason: 'Client Tax Assessment Dispute Briefing',
      explanation: 'Need Principal review on VAT reconciliation findings before issuing draft management letter.',
      requestedDate: '2026-12-08',
      status: 'pending',
      decisionNotes: null,
      decidedBy: null,
      decidedByName: null,
      decidedAt: null,
      createdAt: daysAgo(1, 13),
    },
    {
      id: 'mtg_002',
      requesterId: 'usr_receptionist',
      requesterName: 'Selamawit Bekele',
      requesterRole: 'receptionist',
      reason: 'Q4 Treasury & Vendor Schedule Alignment',
      explanation: 'Coordinate scheduled audit supply disbursements.',
      requestedDate: '2026-12-04',
      status: 'accepted',
      decisionNotes: 'Confirmed for 10:30 AM in Executive Office.',
      decidedBy: 'usr_principal',
      decidedByName: 'Tibebe Mengistu',
      decidedAt: daysAgo(4, 15),
      createdAt: daysAgo(5, 9),
    },
  ];

  const maintenance: MaintenanceExpenseRecord[] = [
    {
      id: 'mnt_001',
      submittedBy: 'usr_tech_advisor',
      submittedByName: 'Amanueal Getahun',
      category: 'Hardware Replacement',
      itemDescription: '8 GB RAM DDR4 ECC Module (Audit Workstation #4)',
      estimatedCost: 10000,
      actualCost: 10000,
      receiptAvailable: false,
      receiptFileName: null,
      receiptDataUrl: null,
      noReceiptReason: 'Receipt unavailable — sourced from certified urgent parts vendor on Bole Road.',
      submissionDate: '2026-12-02',
      status: 'approved',
      reviewedBy: 'usr_principal',
      reviewedByName: 'Tibebe Mengistu',
      reviewNotes: 'Approved for workstation reliability.',
      reviewedAt: daysAgo(3, 14),
      createdAt: daysAgo(5, 10),
    },
    {
      id: 'mnt_002',
      submittedBy: 'usr_tech_advisor',
      submittedByName: 'Amanueal Getahun',
      category: 'Software & Security',
      itemDescription: 'Encrypted Offsite Backup Storage Subscription (Annual)',
      estimatedCost: 15600,
      actualCost: 15600,
      receiptAvailable: true,
      receiptFileName: 'backup_invoice_2026.svg',
      receiptDataUrl: sampleReceiptSvg,
      noReceiptReason: null,
      submissionDate: '2026-11-25',
      status: 'completed',
      reviewedBy: 'usr_principal',
      reviewedByName: 'Tibebe Mengistu',
      reviewNotes: 'Verified annual infrastructure renewal.',
      reviewedAt: daysAgo(10, 11),
      createdAt: daysAgo(12, 9),
    },
  ];

  const conversations: StoredConversation[] = [
    {
      id: 'conv_001',
      type: 'direct',
      title: null,
      createdBy: 'usr_principal',
      createdAt: daysAgo(3, 9),
      updatedAt: daysAgo(0, 9),
      participants: [
        { userId: 'usr_principal', lastReadAt: daysAgo(0, 9) },
        { userId: 'usr_dawit', lastReadAt: daysAgo(1, 16) },
      ],
    },
    {
      id: 'conv_002',
      type: 'direct',
      title: null,
      createdBy: 'usr_principal',
      createdAt: daysAgo(2, 10),
      updatedAt: daysAgo(2, 12),
      participants: [
        { userId: 'usr_principal', lastReadAt: daysAgo(2, 12) },
        { userId: 'usr_receptionist', lastReadAt: daysAgo(2, 12) },
      ],
    },
  ];

  const messages: ChatMessage[] = [
    {
      id: 'msg_001',
      conversationId: 'conv_001',
      senderId: 'usr_principal',
      senderName: 'Tibebe Mengistu',
      senderRole: 'principal',
      body: 'Dawit, please upload the signed Awash Manufacturing management representation letter once finalized.',
      attachmentName: null,
      attachmentType: null,
      attachmentDataUrl: null,
      createdAt: daysAgo(1, 15),
      readByUserIds: ['usr_principal'],
    },
    {
      id: 'msg_002',
      conversationId: 'conv_001',
      senderId: 'usr_dawit',
      senderName: 'Dawit Haile',
      senderRole: 'employee',
      body: 'Understood, Principal. The partner sign-off sheet is ready and will be brought to your office shortly.',
      attachmentName: null,
      attachmentType: null,
      attachmentDataUrl: null,
      createdAt: daysAgo(0, 8),
      readByUserIds: ['usr_dawit'],
    },
    {
      id: 'msg_003',
      conversationId: 'conv_002',
      senderId: 'usr_principal',
      senderName: 'Tibebe Mengistu',
      senderRole: 'principal',
      body: 'Selamawit, please disburse the approved ETB 7,400.00 tax compendium expense and upload the transfer receipt.',
      attachmentName: null,
      attachmentType: null,
      attachmentDataUrl: null,
      createdAt: daysAgo(2, 12),
      readByUserIds: ['usr_principal', 'usr_receptionist'],
    },
  ];

  const notifications: NotificationRecord[] = [
    {
      id: 'ntf_001',
      userId: 'usr_principal',
      category: 'expense',
      title: 'New Expense Authorization Request',
      message: 'Tigist Kebede submitted an expense for ETB 24,500.00 (Forensic Software Renewal).',
      relatedModule: 'expense_management',
      relatedId: 'exp_004',
      isRead: false,
      createdAt: daysAgo(1, 11),
    },
    {
      id: 'ntf_002',
      userId: 'usr_principal',
      category: 'payment',
      title: 'Payment Verification Flagged',
      message: 'Payment for Stationery Supplies (ETB 4,350.00) flagged: amount discrepancy and missing receipt.',
      relatedModule: 'payment_verification',
      relatedId: 'pay_002',
      isRead: false,
      createdAt: daysAgo(6, 15),
    },
    {
      id: 'ntf_003',
      userId: 'usr_principal',
      category: 'leave',
      title: 'Pending Leave Request',
      message: 'Dawit Haile requested leave from 2026-12-14 to 2026-12-16.',
      relatedModule: 'leave_management',
      relatedId: 'lv_001',
      isRead: false,
      createdAt: daysAgo(1, 10),
    },
    {
      id: 'ntf_004',
      userId: 'usr_dawit',
      category: 'summons',
      title: 'Executive Summons Received',
      message: 'Principal Tibebe Mengistu summoned you: Statutory Audit File Sign-Off.',
      relatedModule: 'summons',
      relatedId: 'sum_001',
      isRead: false,
      createdAt: daysAgo(0, 8),
    },
    {
      id: 'ntf_005',
      userId: 'usr_receptionist',
      category: 'payment',
      title: 'Authorized Payment Instruction',
      message: 'Expense exp_002 (ETB 7,400.00) is authorized and awaiting payment disbursement.',
      relatedModule: 'payment_processing',
      relatedId: 'exp_002',
      isRead: false,
      createdAt: daysAgo(2, 13),
    },
  ];

  const auditLogs: AuditLogRecord[] = [
    {
      id: 'aud_001',
      userId: 'usr_principal',
      userName: 'Tibebe Mengistu',
      userRole: 'principal',
      action: 'EXPENSE_AUTHORIZED',
      module: 'expense_management',
      affectedRecord: 'exp_002',
      previousValue: { status: 'pending_approval' },
      newValue: { status: 'awaiting_payment', approvedAmount: 7400 },
      metadata: null,
      createdAt: daysAgo(2, 13),
    },
    {
      id: 'aud_002',
      userId: 'usr_receptionist',
      userName: 'Selamawit Bekele',
      userRole: 'receptionist',
      action: 'PAYMENT_RECORDED_FLAGGED',
      module: 'payment_verification',
      affectedRecord: 'pay_002',
      previousValue: { status: 'awaiting_payment' },
      newValue: {
        status: 'payment_verification_required',
        actualAmountPaid: 4350,
        flags: ['AMOUNT_DISCREPANCY', 'MISSING_RECEIPT'],
      },
      metadata: null,
      createdAt: daysAgo(6, 15),
    },
    {
      id: 'aud_003',
      userId: 'usr_tech_advisor',
      userName: 'Amanueal Getahun',
      userRole: 'tech_advisor',
      action: 'MAINTENANCE_EXPENSE_LOGGED',
      module: 'technical_maintenance',
      affectedRecord: 'mnt_001',
      previousValue: null,
      newValue: { item: '8 GB RAM DDR4 ECC Module', estimatedCost: 10000, receiptAvailable: false },
      metadata: null,
      createdAt: daysAgo(5, 10),
    },
  ];

  return {
    config: {
      firm_name: 'Tibebe Mengistu Authorized Auditors',
      currency_code: 'ETB',
      employee_to_employee_messaging: 'true',
      require_receipt_threshold_etb: '500',
      fiscal_year: '2026',
      bootstrap_completed: '1',
      maintenance_mode: 'false',
    },
    users,
    leaves,
    expenses,
    payments,
    summons,
    meetings,
    maintenance,
    conversations,
    messages,
    notifications,
    auditLogs,
    backups: [],
    deletedUserIds: [],
  };
}

function getStore(): StaticStore {
  const raw = readRawStorage();
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as StaticStore;
      if (parsed && Array.isArray(parsed.users) && parsed.config) {
        let migrated = false;
        for (const u of parsed.users) {
          if ((u.id === 'usr_tech_advisor' || u.role === 'tech_advisor') && u.isHiddenFromDirectory) {
            u.isHiddenFromDirectory = false;
            migrated = true;
          }
        }
        if (migrated) {
          writeRawStorage(JSON.stringify(parsed));
        }
        return parsed;
      }
    } catch {
      // Fall through and re-seed
    }
  }
  const initial = createInitialStore();
  writeRawStorage(JSON.stringify(initial));
  return initial;
}

function saveStore(store: StaticStore, moduleName: string): void {
  writeRawStorage(JSON.stringify(store));
  notifyMutation(moduleName);
}

function toPublicUser(u: StoredUser): UserRecord {
  const { passwordHash: _ph, passwordSalt: _ps, ...rest } = u;
  return rest;
}

function appendAuditLog(
  store: StaticStore,
  params: {
    userId: string;
    userName: string;
    userRole: UserRole | 'system';
    action: string;
    module: string;
    affectedRecord: string;
    previousValue?: Record<string, unknown> | null;
    newValue?: Record<string, unknown> | null;
    metadata?: Record<string, unknown> | null;
  }
): void {
  store.auditLogs.unshift({
    id: createId('aud'),
    userId: params.userId,
    userName: params.userName,
    userRole: params.userRole,
    action: params.action,
    module: params.module,
    affectedRecord: params.affectedRecord,
    previousValue: params.previousValue ?? null,
    newValue: params.newValue ?? null,
    metadata: params.metadata ?? null,
    createdAt: new Date().toISOString(),
  });
}

function addNotification(
  store: StaticStore,
  params: {
    userId: string;
    category: NotificationRecord['category'];
    title: string;
    message: string;
    relatedModule: NavModuleId;
    relatedId?: string | null;
  }
): void {
  store.notifications.unshift({
    id: createId('ntf'),
    userId: params.userId,
    category: params.category,
    title: params.title,
    message: params.message,
    relatedModule: params.relatedModule,
    relatedId: params.relatedId ?? null,
    isRead: false,
    createdAt: new Date().toISOString(),
  });
}

function extractToken(options: RequestInit): string | null {
  const headers = new Headers(options.headers);
  const authHeader = headers.get('Authorization') || headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  return authHeader.slice(7).trim();
}

function requireAuthUser(store: StaticStore, options: RequestInit): StoredUser {
  const token = extractToken(options);
  if (!token) {
    throw new StaticHttpError('Authentication required.', 401);
  }
  const session = activeSessions.get(token);
  if (!session) {
    throw new StaticHttpError('Your authentication session has expired. Please sign in again.', 401);
  }
  const now = Date.now();
  if (now - session.lastActiveAt > STATIC_IDLE_TIMEOUT_MS) {
    activeSessions.delete(token);
    throw new StaticHttpError('Session expired after 60 minutes of inactivity. Please sign in again.', 401);
  }
  const user = store.users.find((u) => u.id === session.userId);
  if (!user || !user.isActive) {
    activeSessions.delete(token);
    throw new StaticHttpError('Account is inactive or unavailable.', 401);
  }
  session.lastActiveAt = now;
  return user;
}

function requireAdminUser(user: StoredUser): void {
  if (!isAdminRole(user.role)) {
    throw new StaticHttpError('Administrator authorization required.', 403);
  }
}

function requireTechAdvisorUser(user: StoredUser): void {
  if (user.role !== 'tech_advisor') {
    throw new StaticHttpError('Restricted to Chief Technology Advisor.', 403);
  }
}

function parseBody<T>(options: RequestInit): T {
  if (!options.body || typeof options.body !== 'string') {
    return {} as T;
  }
  try {
    return JSON.parse(options.body) as T;
  } catch {
    throw new StaticHttpError('Invalid JSON request payload.', 400);
  }
}

export async function handleStaticApiRequest<T>(
  rawPath: string,
  options: RequestInit = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const url = new URL(rawPath, 'https://imc.local');
  const pathname = url.pathname;
  const store = getStore();

  // ---- AUTH ----
  if (method === 'GET' && pathname === '/api/auth/status') {
    return {
      needsSetup: store.config.bootstrap_completed !== '1',
      firmName: store.config.firm_name || 'Tibebe Mengistu Authorized Auditors',
    } as T;
  }

  if (method === 'POST' && pathname === '/api/auth/bootstrap') {
    if (store.config.bootstrap_completed === '1') {
      throw new StaticHttpError('Initial setup has already been completed.', 400);
    }
    const body = parseBody<{
      principalPassword?: string;
      techAdvisorPassword?: string;
      staffPassword?: string;
    }>(options);
    if (
      !body.principalPassword ||
      body.principalPassword.length < 8 ||
      !body.techAdvisorPassword ||
      body.techAdvisorPassword.length < 8 ||
      !body.staffPassword ||
      body.staffPassword.length < 8
    ) {
      throw new StaticHttpError('All initial passwords must be at least 8 characters.', 400);
    }
    if (body.principalPassword === body.techAdvisorPassword) {
      throw new StaticHttpError(
        'Tech Advisor Super Administrator password must be distinct from the Principal password.',
        400
      );
    }
    const pHash = await hashPassword(body.principalPassword);
    const tHash = await hashPassword(body.techAdvisorPassword);
    const sHash = await hashPassword(body.staffPassword);
    for (const u of store.users) {
      if (u.role === 'principal') {
        u.passwordHash = pHash.hash;
        u.passwordSalt = pHash.salt;
      } else if (u.role === 'tech_advisor') {
        u.passwordHash = tHash.hash;
        u.passwordSalt = tHash.salt;
      } else {
        u.passwordHash = sHash.hash;
        u.passwordSalt = sHash.salt;
      }
      u.updatedAt = new Date().toISOString();
    }
    store.config.bootstrap_completed = '1';
    saveStore(store, 'auth');
    return { ok: true } as T;
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    const body = parseBody<{ identifier?: string; password?: string }>(options);
    const identifier = String(body.identifier || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!identifier || !password) {
      throw new StaticHttpError('Username or email and password are required.', 400);
    }

    const user = store.users.find(
      (u) => u.username.toLowerCase() === identifier || u.email.toLowerCase() === identifier
    );
    if (!user || !user.isActive) {
      throw new StaticHttpError('Invalid username, email, or password.', 401);
    }

    const valid = await verifyPassword(password, user.passwordSalt, user.passwordHash);
    if (!valid) {
      throw new StaticHttpError('Invalid username, email, or password.', 401);
    }

    const nowIso = new Date().toISOString();
    user.lastLoginAt = nowIso;
    const token = `imc_static_${randomHex(20)}`;
    activeSessions.set(token, { userId: user.id, lastActiveAt: Date.now() });

    appendAuditLog(store, {
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'LOGIN_SUCCESS',
      module: 'auth',
      affectedRecord: user.id,
      newValue: { username: user.username, mode: 'static_browser' },
    });
    saveStore(store, 'auth');

    const session: AuthSession = {
      token,
      user: toPublicUser(user),
    };
    return session as T;
  }

  // ---- AUTHENTICATED ROUTES ----
  const authUser = requireAuthUser(store, options);

  if (method === 'GET' && pathname === '/api/auth/me') {
    return { user: toPublicUser(authUser) } as T;
  }

  if (method === 'POST' && pathname === '/api/auth/change-password') {
    const body = parseBody<{ currentPassword?: string; newPassword?: string }>(options);
    if (!body.currentPassword || !body.newPassword) {
      throw new StaticHttpError('Current and new passwords are required.', 400);
    }
    if (body.newPassword.length < 8) {
      throw new StaticHttpError('New password must be at least 8 characters.', 400);
    }
    const valid = await verifyPassword(body.currentPassword, authUser.passwordSalt, authUser.passwordHash);
    if (!valid) {
      throw new StaticHttpError('Current password is incorrect.', 401);
    }
    const next = await hashPassword(body.newPassword);
    authUser.passwordHash = next.hash;
    authUser.passwordSalt = next.salt;
    authUser.mustChangePassword = false;
    authUser.updatedAt = new Date().toISOString();
    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'PASSWORD_CHANGED',
      module: 'settings',
      affectedRecord: authUser.id,
    });
    saveStore(store, 'settings');
    return { ok: true } as T;
  }

  // ---- DASHBOARD OVERVIEW ----
  if (method === 'GET' && pathname === '/api/dashboard/overview') {
    const admin = isAdminRole(authUser.role);
    const nonTechUsers = store.users.filter((u) => u.role !== 'tech_advisor');

    const pendingLeaves = store.leaves.filter(
      (l) => l.status === 'pending' && (admin || l.userId === authUser.id)
    ).length;
    const approvedLeaves = store.leaves.filter(
      (l) => l.status === 'approved' && (admin || l.userId === authUser.id)
    ).length;

    const pendingExpenses = store.expenses.filter(
      (e) =>
        e.status === 'pending_approval' &&
        (admin || authUser.role === 'receptionist' || e.requesterId === authUser.id)
    ).length;

    const awaitingExpenses = store.expenses.filter((e) => e.status === 'awaiting_payment');
    const paidExpenses = store.expenses.filter((e) => e.status === 'paid');
    const verifiedPayments = store.payments.filter((p) => p.verificationStatus === 'verified');
    const flaggedPayments = store.payments.filter((p) => p.verificationStatus === 'flagged');

    let unreadMessages = 0;
    for (const conv of store.conversations) {
      const part = conv.participants.find((p) => p.userId === authUser.id);
      if (!part) continue;
      unreadMessages += store.messages.filter(
        (m) =>
          m.conversationId === conv.id &&
          m.senderId !== authUser.id &&
          (!part.lastReadAt || m.createdAt > part.lastReadAt)
      ).length;
    }

    const pendingMeetings = store.meetings.filter(
      (m) => m.status === 'pending' && (admin || m.requesterId === authUser.id)
    ).length;

    const activeSummons = store.summons.filter(
      (s) => s.status === 'pending' && (admin || s.recipientId === authUser.id)
    ).length;

    const maintenanceTotalEtb = store.maintenance.reduce(
      (sum, m) => sum + (m.actualCost ?? m.estimatedCost),
      0
    );

    const activityFeed = (
      admin
        ? store.auditLogs.slice(0, 12)
        : store.auditLogs.filter((a) => a.userId === authUser.id).slice(0, 10)
    ).map((a) => ({
      id: a.id,
      user_name: a.userName,
      user_role: a.userRole,
      action: a.action,
      module: a.module,
      affected_record: a.affectedRecord,
      created_at: a.createdAt,
    }));

    const monthMap = new Map<string, { requested: number; authorized: number; paid: number }>();
    for (const e of store.expenses) {
      const month = e.submissionDate.slice(0, 7);
      const cur = monthMap.get(month) || { requested: 0, authorized: 0, paid: 0 };
      cur.requested += e.requestedAmount;
      if (
        e.status === 'awaiting_payment' ||
        e.status === 'paid' ||
        e.status === 'payment_verification_required'
      ) {
        cur.authorized += e.approvedAmount ?? 0;
      }
      monthMap.set(month, cur);
    }
    for (const p of store.payments) {
      const month = p.paymentDate.slice(0, 7);
      const cur = monthMap.get(month) || { requested: 0, authorized: 0, paid: 0 };
      cur.paid += p.actualAmountPaid;
      monthMap.set(month, cur);
    }
    const financialSeries = Array.from(monthMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, v]) => ({ month, ...v }));

    const leaveCounts = new Map<string, number>();
    for (const l of store.leaves) {
      leaveCounts.set(l.status, (leaveCounts.get(l.status) ?? 0) + 1);
    }
    const leaveByStatus = Array.from(leaveCounts.entries()).map(([status, count]) => ({
      status,
      count,
    }));

    const catMap = new Map<string, { count: number; total: number }>();
    for (const e of store.expenses) {
      const cur = catMap.get(e.category) || { count: 0, total: 0 };
      cur.count += 1;
      cur.total += e.requestedAmount;
      catMap.set(e.category, cur);
    }
    const expenseByCategory = Array.from(catMap.entries())
      .map(([category, v]) => ({ category, ...v }))
      .sort((a, b) => b.total - a.total);

    return {
      stats: {
        totalEmployees: nonTechUsers.length,
        activeEmployees: nonTechUsers.filter((u) => u.isActive).length,
        pendingLeaves,
        approvedLeaves,
        pendingExpenses,
        awaitingPaymentCount: awaitingExpenses.length,
        awaitingPaymentTotalEtb: awaitingExpenses.reduce((s, e) => s + (e.approvedAmount ?? 0), 0),
        completedPaymentsCount: paidExpenses.length,
        completedPaymentsTotalEtb: verifiedPayments.reduce((s, p) => s + p.actualAmountPaid, 0),
        flaggedPaymentsCount: flaggedPayments.length,
        unreadMessages,
        pendingMeetings,
        activeSummons,
        maintenanceTotalEtb,
      },
      activityFeed,
      charts: {
        financialSeries,
        leaveByStatus,
        expenseByCategory,
      },
    } as T;
  }

  // ---- USERS & DIRECTORY ----
  if (method === 'GET' && pathname === '/api/users') {
    const includeHidden = url.searchParams.get('includeHidden') === '1';
    const publicUsers = store.users.map(toPublicUser);
    const visible = filterVisibleDirectoryUsers(
      publicUsers,
      authUser.role,
      includeHidden && authUser.role === 'tech_advisor'
    );
    return {
      users: visible.map((u) => ({
        ...u,
        isOnline: Array.from(activeSessions.values()).some((s) => s.userId === u.id),
      })),
    } as T;
  }

  if (method === 'POST' && pathname === '/api/users') {
    requireAdminUser(authUser);
    const body = parseBody<{
      username?: string;
      email?: string;
      fullName?: string;
      role?: UserRole;
      department?: string;
      jobTitle?: string;
      phone?: string;
      password?: string;
    }>(options);

    const username = String(body.username || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const fullName = String(body.fullName || '').trim();
    const password = String(body.password || '');
    const role: UserRole =
      body.role === 'principal' || body.role === 'receptionist' || body.role === 'employee'
        ? body.role
        : body.role === 'tech_advisor' && authUser.role === 'tech_advisor'
          ? 'tech_advisor'
          : 'employee';

    if (!username || !email || !fullName || password.length < 8) {
      throw new StaticHttpError(
        'Username, email, full name, and a password of at least 8 characters are required.',
        400
      );
    }

    const exists = store.users.some(
      (u) => u.username.toLowerCase() === username.toLowerCase() || u.email.toLowerCase() === email
    );
    if (exists) {
      throw new StaticHttpError('A user with that username or email already exists.', 409);
    }

    const hashed = await hashPassword(password);
    const nowIso = new Date().toISOString();
    const created: StoredUser = {
      id: createId('usr'),
      username,
      email,
      fullName,
      role,
      department: String(body.department || 'Statutory Audit').trim(),
      jobTitle: String(body.jobTitle || 'Auditor').trim(),
      phone: String(body.phone || '').trim(),
      avatarUrl: null,
      passwordHash: hashed.hash,
      passwordSalt: hashed.salt,
      isActive: true,
      isHiddenFromDirectory: false,
      mustChangePassword: true,
      customPermissions: role === 'tech_advisor' ? ['*'] : [],
      createdAt: nowIso,
      updatedAt: nowIso,
      lastLoginAt: null,
    };
    store.users.push(created);

    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'USER_CREATED',
      module: 'employees',
      affectedRecord: created.id,
      newValue: { username: created.username, role: created.role },
    });
    saveStore(store, 'employees');
    return { user: toPublicUser(created) } as T;
  }

  const userPatchMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
  if (method === 'PATCH' && userPatchMatch) {
    const targetId = decodeURIComponent(userPatchMatch[1]);
    const target = store.users.find((u) => u.id === targetId);
    if (!target) {
      throw new StaticHttpError('User account not found.', 404);
    }
    const body = parseBody<{
      fullName?: string;
      phone?: string;
      department?: string;
      jobTitle?: string;
      role?: UserRole;
      isActive?: boolean;
      customPermissions?: string[];
    }>(options);

    const isSelf = authUser.id === target.id;
    if (!isSelf) {
      const check = canModifyUserAccount(authUser.role, authUser.id, target);
      if (!check.allowed) {
        throw new StaticHttpError(check.reason || 'Permission denied.', 403);
      }
    }

    if (body.isActive === false) {
      const deact = canDeleteOrDeactivateUser(authUser.role, authUser.id, target);
      if (!deact.allowed) {
        throw new StaticHttpError(deact.reason || 'Cannot deactivate account.', 403);
      }
    }

    if (typeof body.fullName === 'string' && body.fullName.trim()) {
      target.fullName = body.fullName.trim();
    }
    if (typeof body.phone === 'string') {
      target.phone = body.phone.trim();
    }
    if (!isSelf || isAdminRole(authUser.role)) {
      if (typeof body.department === 'string') target.department = body.department.trim();
      if (typeof body.jobTitle === 'string') target.jobTitle = body.jobTitle.trim();
      if (typeof body.isActive === 'boolean' && target.role !== 'tech_advisor') {
        target.isActive = body.isActive;
      }
      if (body.role && isAdminRole(authUser.role) && target.role !== 'tech_advisor') {
        if (body.role !== 'tech_advisor' || authUser.role === 'tech_advisor') {
          target.role = body.role;
        }
      }
      if (Array.isArray(body.customPermissions) && authUser.role === 'tech_advisor') {
        target.customPermissions = body.customPermissions;
      }
    }
    target.updatedAt = new Date().toISOString();

    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'USER_UPDATED',
      module: 'employees',
      affectedRecord: target.id,
      newValue: { fullName: target.fullName, role: target.role, isActive: target.isActive },
    });
    saveStore(store, 'employees');
    return { user: toPublicUser(target) } as T;
  }

  const resetPwMatch = pathname.match(/^\/api\/users\/([^/]+)\/reset-password$/);
  if (method === 'POST' && resetPwMatch) {
    requireAdminUser(authUser);
    const targetId = decodeURIComponent(resetPwMatch[1]);
    const target = store.users.find((u) => u.id === targetId);
    if (!target) {
      throw new StaticHttpError('User account not found.', 404);
    }
    const check = canModifyUserAccount(authUser.role, authUser.id, target);
    if (!check.allowed) {
      throw new StaticHttpError(check.reason || 'Permission denied.', 403);
    }
    const body = parseBody<{ newPassword?: string }>(options);
    if (!body.newPassword || body.newPassword.length < 8) {
      throw new StaticHttpError('Password must be at least 8 characters.', 400);
    }
    const hashed = await hashPassword(body.newPassword);
    target.passwordHash = hashed.hash;
    target.passwordSalt = hashed.salt;
    target.mustChangePassword = true;
    target.updatedAt = new Date().toISOString();

    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'USER_PASSWORD_RESET',
      module: 'employees',
      affectedRecord: target.id,
    });
    saveStore(store, 'employees');
    return { ok: true } as T;
  }

  const userDeleteMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
  if (method === 'DELETE' && userDeleteMatch) {
    requireAdminUser(authUser);
    const targetId = decodeURIComponent(userDeleteMatch[1]);
    const target = store.users.find((u) => u.id === targetId);
    if (!target) {
      throw new StaticHttpError('User account not found.', 404);
    }
    const check = canDeleteOrDeactivateUser(authUser.role, authUser.id, target);
    if (!check.allowed) {
      throw new StaticHttpError(check.reason || 'This account cannot be removed.', 403);
    }

    const removedExpenseIds = new Set(
      store.expenses.filter((e) => e.requesterId === targetId).map((e) => e.id)
    );
    const removedConvIds = new Set(
      store.conversations
        .filter((c) => c.type === 'direct' && c.participants.some((p) => p.userId === targetId))
        .map((c) => c.id)
    );

    store.users = store.users.filter((u) => u.id !== targetId);
    store.leaves = store.leaves
      .filter((l) => l.userId !== targetId)
      .map((l) => (l.reviewedBy === targetId ? { ...l, reviewedBy: null } : l));
    store.expenses = store.expenses
      .filter((e) => e.requesterId !== targetId)
      .map((e) => (e.approvedBy === targetId ? { ...e, approvedBy: null } : e));
    store.payments = store.payments
      .filter((p) => !removedExpenseIds.has(p.expenseId))
      .map((p) => ({
        ...p,
        paidBy: p.paidBy === targetId ? authUser.id : p.paidBy,
        verifiedBy: p.verifiedBy === targetId ? null : p.verifiedBy,
      }));
    store.summons = store.summons.filter((s) => s.issuedBy !== targetId && s.recipientId !== targetId);
    store.meetings = store.meetings
      .filter((m) => m.requesterId !== targetId)
      .map((m) => (m.decidedBy === targetId ? { ...m, decidedBy: null } : m));
    store.maintenance = store.maintenance.map((m) => ({
      ...m,
      submittedBy: m.submittedBy === targetId ? authUser.id : m.submittedBy,
      reviewedBy: m.reviewedBy === targetId ? null : m.reviewedBy,
    }));
    store.conversations = store.conversations
      .filter((c) => !removedConvIds.has(c.id))
      .map((c) => ({
        ...c,
        createdBy: c.createdBy === targetId ? authUser.id : c.createdBy,
        participants: c.participants.filter((p) => p.userId !== targetId),
      }));
    store.messages = store.messages.filter(
      (m) => !removedConvIds.has(m.conversationId) && m.senderId !== targetId
    );
    store.notifications = store.notifications.filter((n) => n.userId !== targetId);

    for (const [tok, sess] of activeSessions.entries()) {
      if (sess.userId === targetId) {
        activeSessions.delete(tok);
      }
    }

    const prevDeleted = Array.isArray(store.deletedUserIds) ? store.deletedUserIds : [];
    if (!prevDeleted.includes(targetId)) {
      store.deletedUserIds = [...prevDeleted, targetId].slice(-200);
    }

    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'USER_REMOVED',
      module: 'employees',
      affectedRecord: target.id,
      previousValue: {
        username: target.username,
        fullName: target.fullName,
        email: target.email,
        role: target.role,
        department: target.department,
      },
    });
    saveStore(store, 'employees');
    return { ok: true, removedUserId: targetId } as T;
  }

  // ---- CONVERSATIONS & MESSAGES ----
  if (method === 'GET' && pathname === '/api/conversations') {
    const canSeeAll = authUser.role === 'tech_advisor' || authUser.role === 'principal';
    const relevant = store.conversations.filter(
      (c) => c.participants.some((p) => p.userId === authUser.id) || (canSeeAll && c.type === 'oversight')
    );

    const summaries = relevant
      .map((conv) => {
        const myPart = conv.participants.find((p) => p.userId === authUser.id);
        const convMessages = store.messages
          .filter((m) => m.conversationId === conv.id)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        const lastMsg = convMessages[convMessages.length - 1] ?? null;
        const unreadCount = myPart
          ? convMessages.filter(
              (m) =>
                m.senderId !== authUser.id &&
                (!myPart.lastReadAt || m.createdAt > myPart.lastReadAt)
            ).length
          : 0;

        return {
          id: conv.id,
          type: conv.type,
          title: conv.title,
          participants: conv.participants.map((p) => {
            const u = store.users.find((x) => x.id === p.userId);
            return {
              id: p.userId,
              fullName: u?.fullName ?? 'Staff Member',
              role: u?.role ?? 'employee',
              jobTitle: u?.jobTitle ?? '',
              avatarUrl: u?.avatarUrl ?? null,
              isOnline: Array.from(activeSessions.values()).some((s) => s.userId === p.userId),
            };
          }),
          lastMessage: lastMsg
            ? {
                id: lastMsg.id,
                senderId: lastMsg.senderId,
                senderName: lastMsg.senderName,
                body: lastMsg.body,
                createdAt: lastMsg.createdAt,
                hasAttachment: Boolean(lastMsg.attachmentName),
              }
            : null,
          unreadCount,
          updatedAt: conv.updatedAt,
        };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const e2eEnabled = store.config.employee_to_employee_messaging === 'true';
    return {
      conversations: summaries,
      employeeToEmployeeEnabled: e2eEnabled,
      employeeToEmployeeMessaging: e2eEnabled,
    } as T;
  }

  if (method === 'POST' && pathname === '/api/conversations') {
    const body = parseBody<{ recipientId?: string; participantId?: string; title?: string }>(options);
    const recipientId = body.recipientId || body.participantId || '';
    const recipient = store.users.find((u) => u.id === recipientId);
    if (!recipient) {
      throw new StaticHttpError('Recipient not found.', 404);
    }
    const allowed = canMessageUser({
      senderRole: authUser.role,
      recipientRole: recipient.role,
      employeeToEmployeeEnabled: store.config.employee_to_employee_messaging === 'true',
    });
    if (!allowed) {
      throw new StaticHttpError('Direct employee-to-employee messaging is restricted.', 403);
    }

    const existing = store.conversations.find(
      (c) =>
        c.type === 'direct' &&
        c.participants.length === 2 &&
        c.participants.some((p) => p.userId === authUser.id) &&
        c.participants.some((p) => p.userId === recipient.id)
    );
    if (existing) {
      return { conversationId: existing.id } as T;
    }

    const nowIso = new Date().toISOString();
    const convId = createId('conv');
    store.conversations.push({
      id: convId,
      type: 'direct',
      title: body.title || null,
      createdBy: authUser.id,
      createdAt: nowIso,
      updatedAt: nowIso,
      participants: [
        { userId: authUser.id, lastReadAt: nowIso },
        { userId: recipient.id, lastReadAt: null },
      ],
    });
    saveStore(store, 'communications');
    return { conversationId: convId } as T;
  }

  const convMessagesMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/messages$/);
  if (convMessagesMatch) {
    const convId = decodeURIComponent(convMessagesMatch[1]);
    const conv = store.conversations.find((c) => c.id === convId);
    if (!conv) {
      throw new StaticHttpError('Conversation not found.', 404);
    }
    const isParticipant = conv.participants.some((p) => p.userId === authUser.id);
    if (!isParticipant && !isAdminRole(authUser.role)) {
      throw new StaticHttpError('Access denied to this conversation.', 403);
    }

    if (method === 'GET') {
      const part = conv.participants.find((p) => p.userId === authUser.id);
      if (part) {
        part.lastReadAt = new Date().toISOString();
        for (const m of store.messages) {
          if (m.conversationId === convId && !m.readByUserIds.includes(authUser.id)) {
            m.readByUserIds.push(authUser.id);
          }
        }
        saveStore(store, 'communications');
      }
      const msgs = store.messages
        .filter((m) => m.conversationId === convId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return { messages: msgs } as T;
    }

    if (method === 'POST') {
      const body = parseBody<{
        body?: string;
        attachmentName?: string | null;
        attachmentType?: string | null;
        attachmentDataUrl?: string | null;
      }>(options);
      const text = String(body.body || '').trim();
      if (!text && !body.attachmentDataUrl) {
        throw new StaticHttpError('Message text or attachment is required.', 400);
      }
      const nowIso = new Date().toISOString();
      const msg: ChatMessage = {
        id: createId('msg'),
        conversationId: convId,
        senderId: authUser.id,
        senderName: authUser.fullName,
        senderRole: authUser.role,
        body: text,
        attachmentName: body.attachmentName ?? null,
        attachmentType: body.attachmentType ?? null,
        attachmentDataUrl: body.attachmentDataUrl ?? null,
        createdAt: nowIso,
        readByUserIds: [authUser.id],
      };
      store.messages.push(msg);
      conv.updatedAt = nowIso;
      const myPart = conv.participants.find((p) => p.userId === authUser.id);
      if (myPart) myPart.lastReadAt = nowIso;

      for (const p of conv.participants) {
        if (p.userId !== authUser.id) {
          addNotification(store, {
            userId: p.userId,
            category: 'message',
            title: `New Message from ${authUser.fullName}`,
            message: text.slice(0, 120) || 'Sent an attachment.',
            relatedModule: 'communications',
            relatedId: convId,
          });
        }
      }
      saveStore(store, 'communications');
      return { message: msg } as T;
    }
  }

  // ---- LEAVE MANAGEMENT ----
  if (method === 'GET' && pathname === '/api/leaves') {
    const admin = isAdminRole(authUser.role);
    const leaves = (admin ? store.leaves : store.leaves.filter((l) => l.userId === authUser.id))
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { leaves } as T;
  }

  if (method === 'POST' && pathname === '/api/leaves') {
    const body = parseBody<{
      startDate?: string;
      returnDate?: string;
      reason?: string;
      notes?: string;
    }>(options);
    const dateErr = validateLeaveDates(String(body.startDate || ''), String(body.returnDate || ''));
    if (dateErr) {
      throw new StaticHttpError(dateErr, 400);
    }
    const reason = String(body.reason || '').trim();
    if (!reason) {
      throw new StaticHttpError('Leave reason is required.', 400);
    }
    const created: LeaveRequestRecord = {
      id: createId('lv'),
      userId: authUser.id,
      employeeName: authUser.fullName,
      employeeTitle: authUser.jobTitle,
      department: authUser.department,
      startDate: String(body.startDate),
      returnDate: String(body.returnDate),
      reason,
      notes: String(body.notes || '').trim(),
      status: 'pending',
      reviewedBy: null,
      reviewedByName: null,
      reviewNotes: null,
      reviewedAt: null,
      createdAt: new Date().toISOString(),
    };
    store.leaves.unshift(created);
    for (const adm of store.users.filter((u) => isAdminRole(u.role) && u.id !== authUser.id)) {
      addNotification(store, {
        userId: adm.id,
        category: 'leave',
        title: 'Pending Leave Request',
        message: `${authUser.fullName} requested leave from ${created.startDate} to ${created.returnDate}.`,
        relatedModule: 'leave_management',
        relatedId: created.id,
      });
    }
    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'LEAVE_SUBMITTED',
      module: 'leave_management',
      affectedRecord: created.id,
      newValue: { startDate: created.startDate, returnDate: created.returnDate, reason: created.reason },
    });
    saveStore(store, 'leave_management');
    return { leave: created } as T;
  }

  const leaveDecMatch = pathname.match(/^\/api\/leaves\/([^/]+)\/decision$/);
  if (method === 'PATCH' && leaveDecMatch) {
    requireAdminUser(authUser);
    const id = decodeURIComponent(leaveDecMatch[1]);
    const leave = store.leaves.find((l) => l.id === id);
    if (!leave) {
      throw new StaticHttpError('Leave request not found.', 404);
    }
    const body = parseBody<{ status?: 'approved' | 'rejected'; decision?: 'approved' | 'rejected'; reviewNotes?: string }>(
      options
    );
    const nextStatus = body.status || body.decision;
    if (nextStatus !== 'approved' && nextStatus !== 'rejected') {
      throw new StaticHttpError('Decision must be approved or rejected.', 400);
    }
    const prevStatus = leave.status;
    leave.status = nextStatus;
    leave.reviewedBy = authUser.id;
    leave.reviewedByName = authUser.fullName;
    leave.reviewNotes = String(body.reviewNotes || '').trim() || null;
    leave.reviewedAt = new Date().toISOString();

    addNotification(store, {
      userId: leave.userId,
      category: 'leave',
      title: `Leave Request ${nextStatus === 'approved' ? 'Approved' : 'Rejected'}`,
      message: `${authUser.fullName} ${nextStatus} your leave request (${leave.startDate} – ${leave.returnDate}).`,
      relatedModule: 'leave_management',
      relatedId: leave.id,
    });
    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: `LEAVE_${nextStatus.toUpperCase()}`,
      module: 'leave_management',
      affectedRecord: leave.id,
      previousValue: { status: prevStatus },
      newValue: { status: nextStatus, reviewNotes: leave.reviewNotes },
    });
    saveStore(store, 'leave_management');
    return { leave } as T;
  }

  // ---- EXPENSES & PAYMENTS ----
  if (method === 'GET' && pathname === '/api/expenses') {
    const canViewAll = isAdminRole(authUser.role) || authUser.role === 'receptionist';
    const expenses = (
      canViewAll ? store.expenses : store.expenses.filter((e) => e.requesterId === authUser.id)
    )
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { expenses } as T;
  }

  if (method === 'POST' && pathname === '/api/expenses') {
    const body = parseBody<{
      description?: string;
      category?: string;
      requestedAmount?: number;
      submissionDate?: string;
      notes?: string;
      attachments?: Array<{ fileName: string; fileType: string; fileDataUrl?: string; dataUrl?: string }>;
    }>(options);

    const description = String(body.description || '').trim();
    const category = String(body.category || 'General Audit Expense').trim();
    const requestedAmount = Number(body.requestedAmount);
    if (!description || !Number.isFinite(requestedAmount) || requestedAmount <= 0) {
      throw new StaticHttpError('Valid description and positive ETB amount are required.', 400);
    }

    const nowIso = new Date().toISOString();
    const expId = createId('exp');
    const attachments = (body.attachments || []).map((a) => ({
      id: createId('att'),
      expenseId: expId,
      fileName: a.fileName,
      fileType: a.fileType,
      fileDataUrl: a.fileDataUrl || a.dataUrl || '',
      uploadedBy: authUser.id,
      createdAt: nowIso,
    }));

    const created: ExpenseRequestRecord = {
      id: expId,
      requesterId: authUser.id,
      requesterName: authUser.fullName,
      requesterRole: authUser.role,
      description,
      category,
      requestedAmount,
      approvedAmount: null,
      submissionDate: body.submissionDate || nowIso.slice(0, 10),
      notes: String(body.notes || '').trim(),
      status: 'pending_approval',
      approvedBy: null,
      approvedByName: null,
      approvedAt: null,
      rejectionReason: null,
      attachments,
      payment: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    store.expenses.unshift(created);
    for (const adm of store.users.filter((u) => isAdminRole(u.role) && u.id !== authUser.id)) {
      addNotification(store, {
        userId: adm.id,
        category: 'expense',
        title: 'New Expense Authorization Request',
        message: `${authUser.fullName} requested ETB ${requestedAmount.toFixed(2)} (${description}).`,
        relatedModule: 'expense_management',
        relatedId: expId,
      });
    }
    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'EXPENSE_SUBMITTED',
      module: 'expense_management',
      affectedRecord: expId,
      newValue: { requestedAmount, category, description },
    });
    saveStore(store, 'expense_management');
    return { expense: created } as T;
  }

  const expAuthMatch = pathname.match(/^\/api\/expenses\/([^/]+)\/authorize$/);
  if (method === 'PATCH' && expAuthMatch) {
    requireAdminUser(authUser);
    const expId = decodeURIComponent(expAuthMatch[1]);
    const exp = store.expenses.find((e) => e.id === expId);
    if (!exp) {
      throw new StaticHttpError('Expense request not found.', 404);
    }
    const check = canAuthorizeExpense(authUser.role, authUser.id, exp.requesterId, exp.status);
    if (!check.allowed) {
      throw new StaticHttpError(check.reason || 'Authorization not permitted.', 403);
    }
    const body = parseBody<{
      decision?: 'approve' | 'reject';
      approvedAmount?: number;
      rejectionReason?: string;
    }>(options);
    const nowIso = new Date().toISOString();
    const prevStatus = exp.status;

    if (body.decision === 'reject') {
      exp.status = 'rejected';
      exp.approvedBy = authUser.id;
      exp.approvedByName = authUser.fullName;
      exp.approvedAt = nowIso;
      exp.rejectionReason = String(body.rejectionReason || '').trim() || 'Rejected by administration.';
      exp.updatedAt = nowIso;

      addNotification(store, {
        userId: exp.requesterId,
        category: 'expense',
        title: 'Expense Request Rejected',
        message: `Expense ${exp.id} was rejected: ${exp.rejectionReason}`,
        relatedModule: 'expense_history',
        relatedId: exp.id,
      });
      appendAuditLog(store, {
        userId: authUser.id,
        userName: authUser.fullName,
        userRole: authUser.role,
        action: 'EXPENSE_REJECTED',
        module: 'expense_management',
        affectedRecord: exp.id,
        previousValue: { status: prevStatus },
        newValue: { status: 'rejected', rejectionReason: exp.rejectionReason },
      });
      saveStore(store, 'expense_management');
      return { expense: exp } as T;
    }

    const approvedAmt =
      typeof body.approvedAmount === 'number' && Number.isFinite(body.approvedAmount) && body.approvedAmount > 0
        ? body.approvedAmount
        : exp.requestedAmount;
    exp.status = 'awaiting_payment';
    exp.approvedAmount = approvedAmt;
    exp.approvedBy = authUser.id;
    exp.approvedByName = authUser.fullName;
    exp.approvedAt = nowIso;
    exp.updatedAt = nowIso;

    for (const r of store.users.filter((u) => u.role === 'receptionist' && u.isActive)) {
      addNotification(store, {
        userId: r.id,
        category: 'payment',
        title: 'Authorized Payment Instruction',
        message: `Expense ${exp.id} (ETB ${approvedAmt.toFixed(2)}) is awaiting disbursement.`,
        relatedModule: 'payment_processing',
        relatedId: exp.id,
      });
    }
    addNotification(store, {
      userId: exp.requesterId,
      category: 'expense',
      title: 'Expense Authorized for Payment',
      message: `${authUser.fullName} authorized ETB ${approvedAmt.toFixed(2)} for "${exp.description}".`,
      relatedModule: 'expense_history',
      relatedId: exp.id,
    });
    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'EXPENSE_AUTHORIZED',
      module: 'expense_management',
      affectedRecord: exp.id,
      previousValue: { status: prevStatus },
      newValue: { status: 'awaiting_payment', approvedAmount: approvedAmt },
    });
    saveStore(store, 'expense_management');
    return { expense: exp } as T;
  }

  const expPayMatch = pathname.match(/^\/api\/expenses\/([^/]+)\/pay$/);
  if (method === 'POST' && expPayMatch) {
    const expId = decodeURIComponent(expPayMatch[1]);
    const exp = store.expenses.find((e) => e.id === expId);
    if (!exp) {
      throw new StaticHttpError('Expense request not found.', 404);
    }
    const check = canProcessPaymentForExpense(authUser.role, exp.status);
    if (!check.allowed) {
      throw new StaticHttpError(check.reason || 'Payment processing not permitted.', 403);
    }

    const body = parseBody<{
      actualAmountPaid?: number;
      paymentDate?: string;
      paymentMethod?: string;
      paymentReference?: string;
      receiptFileName?: string | null;
      receiptDataUrl?: string | null;
      notes?: string;
    }>(options);

    const actualAmountPaid = Number(body.actualAmountPaid);
    const paymentReference = String(body.paymentReference || '').trim();
    if (!Number.isFinite(actualAmountPaid) || actualAmountPaid <= 0 || !paymentReference) {
      throw new StaticHttpError('Valid payment amount and payment reference are required.', 400);
    }

    const existingRefCount = store.payments.filter(
      (p) => p.paymentReference.trim().toLowerCase() === paymentReference.toLowerCase()
    ).length;

    const authorizedAmount = exp.approvedAmount ?? exp.requestedAmount;
    const hasReceipt = Boolean(body.receiptDataUrl || body.receiptFileName);
    const evaluation = evaluatePaymentSubmission({
      authorizedAmount,
      actualAmountPaid,
      hasReceipt,
      existingReferenceCount: existingRefCount,
    });

    const nowIso = new Date().toISOString();
    const payId = createId('pay');
    const payment: PaymentRecord = {
      id: payId,
      expenseId: exp.id,
      expenseDescription: exp.description,
      expenseCategory: exp.category,
      requesterName: exp.requesterName,
      paidBy: authUser.id,
      paidByName: authUser.fullName,
      authorizedAmount,
      actualAmountPaid,
      paymentDate: body.paymentDate || nowIso.slice(0, 10),
      paymentMethod: body.paymentMethod || 'Bank Transfer (CBE)',
      paymentReference,
      receiptFileName: body.receiptFileName ?? null,
      receiptDataUrl: body.receiptDataUrl ?? null,
      notes: String(body.notes || '').trim(),
      verificationStatus: evaluation.verificationStatus,
      discrepancyFlags: evaluation.discrepancyFlags,
      verifiedBy: evaluation.verificationStatus === 'verified' ? authUser.id : null,
      verifiedByName: evaluation.verificationStatus === 'verified' ? authUser.fullName : null,
      verifiedAt: evaluation.verificationStatus === 'verified' ? nowIso : null,
      verificationNotes:
        evaluation.verificationStatus === 'verified'
          ? 'Automatic pre-check passed (exact authorized amount and receipt provided).'
          : null,
      createdAt: nowIso,
    };

    store.payments.unshift(payment);
    exp.status = evaluation.expenseStatus;
    exp.payment = payment;
    exp.updatedAt = nowIso;

    if (evaluation.verificationStatus === 'flagged') {
      for (const adm of store.users.filter((u) => isAdminRole(u.role))) {
        addNotification(store, {
          userId: adm.id,
          category: 'payment',
          title: 'Payment Verification Flagged',
          message: `Payment ${paymentReference} (ETB ${actualAmountPaid.toFixed(2)}) flagged: ${evaluation.discrepancyFlags.join(', ')}.`,
          relatedModule: 'payment_verification',
          relatedId: payId,
        });
      }
    }

    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action:
        evaluation.verificationStatus === 'flagged'
          ? 'PAYMENT_RECORDED_FLAGGED'
          : 'PAYMENT_RECORDED_VERIFIED',
      module: 'payment_processing',
      affectedRecord: payId,
      previousValue: { status: 'awaiting_payment' },
      newValue: {
        status: evaluation.expenseStatus,
        actualAmountPaid,
        flags: evaluation.discrepancyFlags,
      },
    });
    saveStore(store, 'payment_processing');
    return {
      payment,
      expenseStatus: evaluation.expenseStatus,
      verificationStatus: evaluation.verificationStatus,
      discrepancyFlags: evaluation.discrepancyFlags,
    } as T;
  }

  if (method === 'GET' && pathname === '/api/payments') {
    if (!isAdminRole(authUser.role) && authUser.role !== 'receptionist') {
      throw new StaticHttpError('Access restricted to Administrators and Receptionist.', 403);
    }
    const payments = store.payments.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const awaitingPayment = store.expenses
      .filter((e) => e.status === 'awaiting_payment')
      .map((e) => ({
        ...e,
        requester_name: e.requesterName,
        approved_amount: e.approvedAmount,
      }));

    return {
      payments,
      exceptionReport: {
        missingReceipts: payments.filter((p) => p.discrepancyFlags.includes('MISSING_RECEIPT')),
        amountDiscrepancies: payments.filter((p) => p.discrepancyFlags.includes('AMOUNT_DISCREPANCY')),
        duplicateReferences: payments.filter((p) => p.discrepancyFlags.includes('DUPLICATE_REFERENCE')),
        awaitingPayment,
        awaitingVerification: payments.filter((p) => p.verificationStatus === 'flagged'),
      },
    } as T;
  }

  const payVerifyMatch = pathname.match(/^\/api\/payments\/([^/]+)\/verify$/);
  if (method === 'PATCH' && payVerifyMatch) {
    requireAdminUser(authUser);
    const payId = decodeURIComponent(payVerifyMatch[1]);
    const payment = store.payments.find((p) => p.id === payId);
    if (!payment) {
      throw new StaticHttpError('Payment record not found.', 404);
    }
    const body = parseBody<{ decision?: 'verify' | 'keep_flagged'; verificationNotes?: string }>(options);
    const decision = body.decision === 'verify' ? 'verify' : 'keep_flagged';
    const nowIso = new Date().toISOString();
    payment.verificationStatus = decision === 'verify' ? 'verified' : 'flagged';
    payment.verifiedBy = authUser.id;
    payment.verifiedByName = authUser.fullName;
    payment.verifiedAt = nowIso;
    payment.verificationNotes = String(body.verificationNotes || '').trim() || null;

    const exp = store.expenses.find((e) => e.id === payment.expenseId);
    if (exp) {
      exp.status = decision === 'verify' ? 'paid' : 'payment_verification_required';
      exp.payment = payment;
      exp.updatedAt = nowIso;
    }

    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: decision === 'verify' ? 'PAYMENT_VERIFIED' : 'PAYMENT_KEPT_FLAGGED',
      module: 'payment_verification',
      affectedRecord: payment.id,
      newValue: { verificationStatus: payment.verificationStatus, notes: payment.verificationNotes },
    });
    saveStore(store, 'payment_verification');
    return { payment } as T;
  }

  // ---- SUMMONS ----
  if (method === 'GET' && pathname === '/api/summons') {
    const admin = isAdminRole(authUser.role);
    const summons = (
      admin ? store.summons : store.summons.filter((s) => s.recipientId === authUser.id)
    )
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { summons } as T;
  }

  if (method === 'POST' && pathname === '/api/summons') {
    requireAdminUser(authUser);
    const body = parseBody<{
      recipientIds?: string[];
      recipientId?: string;
      reason?: string;
      message?: string;
      deadlineAt?: string | null;
    }>(options);

    const targets = body.recipientIds?.length
      ? body.recipientIds
      : body.recipientId
        ? [body.recipientId]
        : [];
    const reason = String(body.reason || '').trim();
    const message = String(body.message || '').trim();
    if (targets.length === 0 || !reason || !message) {
      throw new StaticHttpError('Recipient(s), reason, and message are required.', 400);
    }

    const batchId = targets.length > 1 ? createId('batch') : null;
    const nowIso = new Date().toISOString();
    const createdList: SummonsRecord[] = [];

    for (const rid of targets) {
      const recipient = store.users.find((u) => u.id === rid);
      if (!recipient) continue;
      const item: SummonsRecord = {
        id: createId('sum'),
        issuedBy: authUser.id,
        issuedByName: authUser.fullName,
        recipientId: recipient.id,
        recipientName: recipient.fullName,
        recipientRole: recipient.role,
        batchId,
        reason,
        message,
        deadlineAt: body.deadlineAt ?? null,
        status: 'pending',
        createdAt: nowIso,
        response: null,
      };
      store.summons.unshift(item);
      createdList.push(item);

      addNotification(store, {
        userId: recipient.id,
        category: 'summons',
        title: 'Executive Summons Received',
        message: `${authUser.fullName} summoned you: ${reason}.`,
        relatedModule: 'summons',
        relatedId: item.id,
      });
    }

    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'SUMMONS_ISSUED',
      module: 'summons',
      affectedRecord: createdList.map((s) => s.id).join(','),
      newValue: { reason, recipientCount: createdList.length },
    });
    saveStore(store, 'summons');
    return { summons: createdList } as T;
  }

  const summonsRespMatch = pathname.match(/^\/api\/summons\/([^/]+)\/respond$/);
  if (method === 'POST' && summonsRespMatch) {
    const sumId = decodeURIComponent(summonsRespMatch[1]);
    const item = store.summons.find((s) => s.id === sumId);
    if (!item) {
      throw new StaticHttpError('Summons not found.', 404);
    }
    if (item.recipientId !== authUser.id && !isAdminRole(authUser.role)) {
      throw new StaticHttpError('Only the summoned recipient can respond.', 403);
    }
    const body = parseBody<{ responseType?: SummonsResponseType; responseNote?: string }>(options);
    if (
      body.responseType !== 'accepted' &&
      body.responseType !== 'request_10_min' &&
      body.responseType !== 'request_15_min'
    ) {
      throw new StaticHttpError('Valid summons response type is required.', 400);
    }
    const nowIso = new Date().toISOString();
    item.status = getSummonsStatusFromResponse(body.responseType);
    item.response = {
      id: createId('sres'),
      responseType: body.responseType,
      responseNote: String(body.responseNote || '').trim() || null,
      respondedAt: nowIso,
    };

    addNotification(store, {
      userId: item.issuedBy,
      category: 'summons',
      title: `Summons Response from ${authUser.fullName}`,
      message: `${authUser.fullName} responded (${item.status}) to "${item.reason}".`,
      relatedModule: 'summons',
      relatedId: item.id,
    });
    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'SUMMONS_RESPONDED',
      module: 'summons',
      affectedRecord: item.id,
      newValue: { status: item.status, note: item.response.responseNote },
    });
    saveStore(store, 'summons');
    return { summons: item } as T;
  }

  // ---- MEETINGS ----
  if (method === 'GET' && pathname === '/api/meetings') {
    const admin = isAdminRole(authUser.role);
    const meetings = (
      admin ? store.meetings : store.meetings.filter((m) => m.requesterId === authUser.id)
    )
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { meetings } as T;
  }

  if (method === 'POST' && pathname === '/api/meetings') {
    const body = parseBody<{ reason?: string; explanation?: string; requestedDate?: string }>(options);
    const reason = String(body.reason || '').trim();
    const requestedDate = String(body.requestedDate || '').trim();
    if (!reason || !requestedDate) {
      throw new StaticHttpError('Meeting reason and requested date are required.', 400);
    }
    const created: MeetingRequestRecord = {
      id: createId('mtg'),
      requesterId: authUser.id,
      requesterName: authUser.fullName,
      requesterRole: authUser.role,
      reason,
      explanation: String(body.explanation || '').trim(),
      requestedDate,
      status: 'pending',
      decisionNotes: null,
      decidedBy: null,
      decidedByName: null,
      decidedAt: null,
      createdAt: new Date().toISOString(),
    };
    store.meetings.unshift(created);
    for (const adm of store.users.filter((u) => isAdminRole(u.role) && u.id !== authUser.id)) {
      addNotification(store, {
        userId: adm.id,
        category: 'meeting',
        title: 'New Meeting Request',
        message: `${authUser.fullName} requested a meeting on ${requestedDate}: ${reason}.`,
        relatedModule: 'meeting_requests',
        relatedId: created.id,
      });
    }
    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'MEETING_REQUESTED',
      module: 'meeting_requests',
      affectedRecord: created.id,
      newValue: { reason, requestedDate },
    });
    saveStore(store, 'meeting_requests');
    return { meeting: created } as T;
  }

  const meetingDecMatch = pathname.match(/^\/api\/meetings\/([^/]+)\/decision$/);
  if (method === 'PATCH' && meetingDecMatch) {
    requireAdminUser(authUser);
    const mtgId = decodeURIComponent(meetingDecMatch[1]);
    const mtg = store.meetings.find((m) => m.id === mtgId);
    if (!mtg) {
      throw new StaticHttpError('Meeting request not found.', 404);
    }
    const body = parseBody<{
      status?: 'accepted' | 'rejected' | 'clarification_requested';
      decision?: 'accepted' | 'rejected' | 'clarification_requested';
      decisionNotes?: string;
    }>(options);
    const nextStatus = body.status || body.decision;
    if (
      nextStatus !== 'accepted' &&
      nextStatus !== 'rejected' &&
      nextStatus !== 'clarification_requested'
    ) {
      throw new StaticHttpError('Valid meeting decision status is required.', 400);
    }
    mtg.status = nextStatus;
    mtg.decisionNotes = String(body.decisionNotes || '').trim() || null;
    mtg.decidedBy = authUser.id;
    mtg.decidedByName = authUser.fullName;
    mtg.decidedAt = new Date().toISOString();

    addNotification(store, {
      userId: mtg.requesterId,
      category: 'meeting',
      title: `Meeting Request Updated (${nextStatus.replace(/_/g, ' ')})`,
      message: `${authUser.fullName} updated your meeting request "${mtg.reason}".`,
      relatedModule: 'meeting_requests',
      relatedId: mtg.id,
    });
    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: `MEETING_${nextStatus.toUpperCase()}`,
      module: 'meeting_requests',
      affectedRecord: mtg.id,
      newValue: { status: nextStatus, decisionNotes: mtg.decisionNotes },
    });
    saveStore(store, 'meeting_requests');
    return { meeting: mtg } as T;
  }

  // ---- TECHNICAL MAINTENANCE ----
  if (method === 'GET' && pathname === '/api/maintenance') {
    requireAdminUser(authUser);
    return {
      records: store.maintenance.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    } as T;
  }

  if (method === 'POST' && pathname === '/api/maintenance') {
    requireAdminUser(authUser);
    const body = parseBody<{
      category?: string;
      itemDescription?: string;
      estimatedCost?: number;
      actualCost?: number | null;
      receiptAvailable?: boolean;
      receiptFileName?: string | null;
      receiptDataUrl?: string | null;
      noReceiptReason?: string | null;
      submissionDate?: string;
    }>(options);

    const itemDescription = String(body.itemDescription || '').trim();
    const estimatedCost = Number(body.estimatedCost);
    if (!itemDescription || !Number.isFinite(estimatedCost) || estimatedCost < 0) {
      throw new StaticHttpError('Item description and valid cost are required.', 400);
    }
    const nowIso = new Date().toISOString();
    const rec: MaintenanceExpenseRecord = {
      id: createId('mnt'),
      submittedBy: authUser.id,
      submittedByName: authUser.fullName,
      category: String(body.category || 'Hardware & Systems').trim(),
      itemDescription,
      estimatedCost,
      actualCost: typeof body.actualCost === 'number' ? body.actualCost : estimatedCost,
      receiptAvailable: Boolean(body.receiptAvailable),
      receiptFileName: body.receiptFileName ?? null,
      receiptDataUrl: body.receiptDataUrl ?? null,
      noReceiptReason: body.noReceiptReason ?? null,
      submissionDate: body.submissionDate || nowIso.slice(0, 10),
      status: 'pending',
      reviewedBy: null,
      reviewedByName: null,
      reviewNotes: null,
      reviewedAt: null,
      createdAt: nowIso,
    };
    store.maintenance.unshift(rec);
    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'MAINTENANCE_EXPENSE_LOGGED',
      module: 'technical_maintenance',
      affectedRecord: rec.id,
      newValue: { itemDescription, estimatedCost },
    });
    saveStore(store, 'technical_maintenance');
    return { record: rec } as T;
  }

  const maintRevMatch = pathname.match(/^\/api\/maintenance\/([^/]+)\/review$/);
  if (method === 'PATCH' && maintRevMatch) {
    requireAdminUser(authUser);
    const mntId = decodeURIComponent(maintRevMatch[1]);
    const rec = store.maintenance.find((m) => m.id === mntId);
    if (!rec) {
      throw new StaticHttpError('Maintenance record not found.', 404);
    }
    const body = parseBody<{
      status?: 'approved' | 'rejected' | 'completed';
      reviewNotes?: string;
      actualCost?: number;
    }>(options);
    if (body.status !== 'approved' && body.status !== 'rejected' && body.status !== 'completed') {
      throw new StaticHttpError('Valid maintenance status is required.', 400);
    }
    rec.status = body.status;
    if (typeof body.actualCost === 'number' && Number.isFinite(body.actualCost)) {
      rec.actualCost = body.actualCost;
    }
    rec.reviewedBy = authUser.id;
    rec.reviewedByName = authUser.fullName;
    rec.reviewNotes = String(body.reviewNotes || '').trim() || null;
    rec.reviewedAt = new Date().toISOString();
    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: `MAINTENANCE_${body.status.toUpperCase()}`,
      module: 'technical_maintenance',
      affectedRecord: rec.id,
      newValue: { status: rec.status },
    });
    saveStore(store, 'technical_maintenance');
    return { record: rec } as T;
  }

  // ---- NOTIFICATIONS ----
  if (method === 'GET' && pathname === '/api/notifications') {
    const list = store.notifications
      .filter((n) => n.userId === authUser.id)
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 40);
    return { notifications: list } as T;
  }

  const ntfReadMatch = pathname.match(/^\/api\/notifications\/([^/]+)\/read$/);
  if (method === 'PATCH' && ntfReadMatch) {
    const id = decodeURIComponent(ntfReadMatch[1]);
    const ntf = store.notifications.find((n) => n.id === id && n.userId === authUser.id);
    if (ntf) {
      ntf.isRead = true;
      saveStore(store, 'notifications');
    }
    return { ok: true } as T;
  }

  if (method === 'POST' && pathname === '/api/notifications/read-all') {
    for (const n of store.notifications) {
      if (n.userId === authUser.id) n.isRead = true;
    }
    saveStore(store, 'notifications');
    return { ok: true } as T;
  }

  // ---- AUDIT TRAIL & REPORTS ----
  if (method === 'GET' && pathname === '/api/my-activity') {
    const logs = store.auditLogs
      .filter((a) => a.userId === authUser.id)
      .slice(0, 100);
    return { logs } as T;
  }

  if (method === 'GET' && pathname === '/api/audit-logs') {
    requireAdminUser(authUser);
    const mod = url.searchParams.get('module') || '';
    const role = url.searchParams.get('role') || '';
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();
    const filtered = store.auditLogs.filter((l) => {
      if (mod && l.module !== mod) return false;
      if (role && l.userRole !== role) return false;
      if (search) {
        const hay = `${l.userName} ${l.action} ${l.module} ${l.affectedRecord}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });
    return { logs: filtered.slice(0, 200) } as T;
  }

  if (method === 'GET' && pathname === '/api/reports/analytics') {
    requireAdminUser(authUser);
    const startDate = url.searchParams.get('startDate') || '';
    const endDate = url.searchParams.get('endDate') || '';
    const expenses =
      startDate && endDate
        ? store.expenses.filter((e) => e.submissionDate >= startDate && e.submissionDate <= endDate)
        : store.expenses;

    const employeeActivity = store.users
      .filter((u) => u.role !== 'tech_advisor')
      .sort((a, b) => a.fullName.localeCompare(b.fullName))
      .map((u) => ({
        id: u.id,
        full_name: u.fullName,
        role: u.role,
        department: u.department,
        job_title: u.jobTitle,
        is_active: u.isActive,
        leave_count: store.leaves.filter((l) => l.userId === u.id).length,
        expense_count: store.expenses.filter((e) => e.requesterId === u.id).length,
        summons_count: store.summons.filter((s) => s.recipientId === u.id).length,
        messages_sent: store.messages.filter((m) => m.senderId === u.id).length,
      }));

    const expSumMap = new Map<string, { count: number; requested_total: number; approved_total: number }>();
    for (const e of expenses) {
      const cur = expSumMap.get(e.status) || { count: 0, requested_total: 0, approved_total: 0 };
      cur.count += 1;
      cur.requested_total += e.requestedAmount;
      cur.approved_total += e.approvedAmount ?? 0;
      expSumMap.set(e.status, cur);
    }
    const expenseSummary = Array.from(expSumMap.entries()).map(([status, v]) => ({ status, ...v }));

    const catMap = new Map<string, { count: number; total: number }>();
    for (const e of expenses) {
      const cur = catMap.get(e.category) || { count: 0, total: 0 };
      cur.count += 1;
      cur.total += e.requestedAmount;
      catMap.set(e.category, cur);
    }
    const categoryBreakdown = Array.from(catMap.entries())
      .map(([category, v]) => ({ category, ...v }))
      .sort((a, b) => b.total - a.total);

    const payMap = new Map<string, { count: number; authorized_total: number; paid_total: number }>();
    for (const p of store.payments) {
      const cur = payMap.get(p.verificationStatus) || {
        count: 0,
        authorized_total: 0,
        paid_total: 0,
      };
      cur.count += 1;
      cur.authorized_total += p.authorizedAmount;
      cur.paid_total += p.actualAmountPaid;
      payMap.set(p.verificationStatus, cur);
    }
    const paymentMetrics = Array.from(payMap.entries()).map(([verification_status, v]) => ({
      verification_status,
      ...v,
    }));

    const mntMap = new Map<string, { count: number; estimated_total: number; actual_total: number }>();
    for (const m of store.maintenance) {
      const cur = mntMap.get(m.category) || { count: 0, estimated_total: 0, actual_total: 0 };
      cur.count += 1;
      cur.estimated_total += m.estimatedCost;
      cur.actual_total += m.actualCost ?? m.estimatedCost;
      mntMap.set(m.category, cur);
    }
    const maintenanceSummary = Array.from(mntMap.entries()).map(([category, v]) => ({
      category,
      ...v,
    }));

    return {
      employeeActivity,
      expenseSummary,
      categoryBreakdown,
      paymentMetrics,
      maintenanceSummary,
      communicationStats: {
        totalConversations: store.conversations.length,
        totalMessages: store.messages.length,
        totalAuditEvents: store.auditLogs.length,
      },
    } as T;
  }

  // ---- SETTINGS ----
  if (method === 'GET' && pathname === '/api/settings') {
    return { config: { ...store.config } } as T;
  }

  if (method === 'PATCH' && pathname === '/api/settings') {
    requireAdminUser(authUser);
    const body = parseBody<Record<string, unknown>>(options);
    const allowedKeys = new Set([
      'firm_name',
      'currency_code',
      'employee_to_employee_messaging',
      'require_receipt_threshold_etb',
      'fiscal_year',
      'maintenance_mode',
    ]);
    for (const [k, v] of Object.entries(body)) {
      if (!allowedKeys.has(k)) continue;
      if (k === 'maintenance_mode' && authUser.role !== 'tech_advisor') continue;
      store.config[k] = String(v);
    }
    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'SETTINGS_UPDATED',
      module: 'settings',
      affectedRecord: 'system_config',
      newValue: body,
    });
    saveStore(store, 'settings');
    return { config: { ...store.config } } as T;
  }

  // ---- TECH ADVISOR ADMIN ----
  if (method === 'GET' && pathname === '/api/admin/database-stats') {
    requireTechAdvisorUser(authUser);
    const rawSize = (readRawStorage() || '').length * 2;
    return {
      tableCounts: [
        { table: 'users', count: store.users.length },
        { table: 'leave_requests', count: store.leaves.length },
        { table: 'expense_requests', count: store.expenses.length },
        { table: 'payment_records', count: store.payments.length },
        { table: 'summons', count: store.summons.length },
        { table: 'meeting_requests', count: store.meetings.length },
        { table: 'technical_maintenance_records', count: store.maintenance.length },
        { table: 'conversations', count: store.conversations.length },
        { table: 'messages', count: store.messages.length },
        { table: 'notifications', count: store.notifications.length },
        { table: 'audit_logs', count: store.auditLogs.length },
      ],
      fileSizeBytes: rawSize,
      integrity: 'ok',
      journalMode: 'Browser Storage + Cloud Firestore',
      onlineUsers: activeSessions.size,
    } as T;
  }

  const previewMatch = pathname.match(/^\/api\/admin\/table-preview\/([^/]+)$/);
  if (method === 'GET' && previewMatch) {
    requireTechAdvisorUser(authUser);
    const table = decodeURIComponent(previewMatch[1]);
    let rows: Array<Record<string, unknown>> = [];
    if (table === 'users') rows = store.users.map((u) => ({ ...toPublicUser(u) }));
    else if (table === 'leave_requests') rows = store.leaves.map((x) => ({ ...x }));
    else if (table === 'expense_requests') rows = store.expenses.map((x) => ({ ...x }));
    else if (table === 'payment_records') rows = store.payments.map((x) => ({ ...x }));
    else if (table === 'summons') rows = store.summons.map((x) => ({ ...x }));
    else if (table === 'meeting_requests') rows = store.meetings.map((x) => ({ ...x }));
    else if (table === 'technical_maintenance_records') rows = store.maintenance.map((x) => ({ ...x }));
    else if (table === 'audit_logs') rows = store.auditLogs.map((x) => ({ ...x }));
    return { rows: rows.slice(0, 25) } as T;
  }

  if (method === 'GET' && pathname === '/api/admin/integrations') {
    requireTechAdvisorUser(authUser);
    return {
      integrations: [
        {
          id: 'firebase_firestore',
          name: 'Firebase Cloud Firestore',
          status: 'connected',
          details: 'Cross-device real-time synchronization & cloud persistence active.',
        },
        {
          id: 'browser_vault',
          name: 'Local Browser Persistence',
          status: 'active',
          details: 'Encrypted-token session guard with persistent static workspace store.',
        },
        {
          id: 'audit_export',
          name: 'Statutory CSV & Snapshot Export',
          status: 'active',
          details: 'Immutable audit trail and full JSON backup downloads enabled.',
        },
      ],
    } as T;
  }

  if (method === 'GET' && pathname === '/api/admin/backups') {
    requireTechAdvisorUser(authUser);
    return {
      backups: store.backups.map(({ snapshotJson: _sj, ...meta }) => meta),
    } as T;
  }

  if (method === 'POST' && pathname === '/api/admin/backups') {
    requireTechAdvisorUser(authUser);
    const nowIso = new Date().toISOString();
    const id = createId('bkp');
    const backupName = `imc_snapshot_${nowIso.slice(0, 10).replace(/-/g, '')}_${store.backups.length + 1}`;
    const recordCounts: Record<string, number> = {
      users: store.users.length,
      leaves: store.leaves.length,
      expenses: store.expenses.length,
      payments: store.payments.length,
      summons: store.summons.length,
      meetings: store.meetings.length,
      maintenance: store.maintenance.length,
      auditLogs: store.auditLogs.length,
    };
    const snapshotJson = JSON.stringify(
      {
        createdAt: nowIso,
        createdBy: authUser.fullName,
        config: store.config,
        users: store.users.map(toPublicUser),
        leaves: store.leaves,
        expenses: store.expenses,
        payments: store.payments,
        summons: store.summons,
        meetings: store.meetings,
        maintenance: store.maintenance,
        auditLogs: store.auditLogs,
      },
      null,
      2
    );
    store.backups.unshift({
      id,
      backupName,
      recordCounts,
      createdByName: authUser.fullName,
      createdAt: nowIso,
      snapshotJson,
    });
    appendAuditLog(store, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'BACKUP_CREATED',
      module: 'backups',
      affectedRecord: id,
    });
    saveStore(store, 'backups');
    return { backup: { id, backupName, recordCounts, createdByName: authUser.fullName, createdAt: nowIso } } as T;
  }

  // ---- CLOUD FIRESTORE SYNC EXPORT / IMPORT ----
  if (method === 'GET' && pathname === '/api/sync/export') {
    const admin = isAdminRole(authUser.role);
    const treasuryOrAdmin = admin || authUser.role === 'receptionist';
    const visibleUsers = filterVisibleDirectoryUsers(
      store.users.map(toPublicUser),
      authUser.role,
      false
    );
    const bundle: LocalSyncExportBundle = {
      config: { ...store.config },
      users: visibleUsers,
      leaves: admin ? store.leaves : store.leaves.filter((l) => l.userId === authUser.id),
      expenses: treasuryOrAdmin
        ? store.expenses
        : store.expenses.filter((e) => e.requesterId === authUser.id),
      payments: treasuryOrAdmin ? store.payments : [],
      summons: admin ? store.summons : store.summons.filter((s) => s.recipientId === authUser.id),
      meetings: admin ? store.meetings : store.meetings.filter((m) => m.requesterId === authUser.id),
      maintenance: admin ? store.maintenance : [],
      auditLogs: admin ? store.auditLogs : store.auditLogs.filter((a) => a.userId === authUser.id),
    };
    return bundle as T;
  }

  if (method === 'POST' && pathname === '/api/sync/import') {
    const admin = isAdminRole(authUser.role);
    const treasuryOrAdmin = admin || authUser.role === 'receptionist';
    const bundle = parseBody<Partial<RemoteSyncBundle>>(options);
    if (!bundle || typeof bundle !== 'object') {
      throw new StaticHttpError('Invalid cloud sync payload.', 400);
    }

    let appliedCount = 0;
    const nowIso = new Date().toISOString();

    if (admin && bundle.workspaceConfig) {
      const cfg = bundle.workspaceConfig;
      const pairs: Array<[string, string]> = [
        ['firm_name', cfg.firmName || 'Tibebe Mengistu Authorized Auditors'],
        ['currency_code', cfg.currencyCode || 'ETB'],
        ['fiscal_year', cfg.fiscalYear || '2026'],
        ['employee_to_employee_messaging', cfg.employeeToEmployeeMessaging ? 'true' : 'false'],
        ['require_receipt_threshold_etb', String(cfg.requireReceiptThresholdEtb ?? 500)],
      ];
      if (authUser.role === 'tech_advisor') {
        pairs.push(['maintenance_mode', cfg.maintenanceMode ? 'true' : 'false']);
      }
      for (const [k, v] of pairs) {
        if (store.config[k] !== v) {
          store.config[k] = v;
          appliedCount += 1;
        }
      }
    }

    if (admin && Array.isArray(bundle.staffProfiles)) {
      const deletedIds = new Set(Array.isArray(store.deletedUserIds) ? store.deletedUserIds : []);
      for (const sp of bundle.staffProfiles) {
        if (!sp?.id || !sp?.username || sp.role === 'tech_advisor' || deletedIds.has(sp.id)) continue;
        const existing = store.users.find(
          (u) => u.id === sp.id || u.username.toLowerCase() === sp.username.toLowerCase()
        );
        if (!existing) {
          store.users.push({
            id: sp.id,
            username: sp.username,
            email: `${sp.username.toLowerCase().replace(/[^a-z0-9._-]/g, '_')}@tmauditors.et`,
            fullName: sp.fullName,
            role: sp.role === 'principal' || sp.role === 'receptionist' ? sp.role : 'employee',
            department: sp.department,
            jobTitle: sp.jobTitle,
            phone: '',
            avatarUrl: null,
            passwordHash: '',
            passwordSalt: '',
            isActive: sp.isActive,
            isHiddenFromDirectory: sp.isHiddenFromDirectory,
            mustChangePassword: true,
            customPermissions: [],
            createdAt: sp.updatedAt || nowIso,
            updatedAt: sp.updatedAt || nowIso,
            lastLoginAt: null,
          });
          appliedCount += 1;
        } else if (existing.role !== 'tech_advisor' && existing.updatedAt < sp.updatedAt) {
          if (
            existing.fullName !== sp.fullName ||
            existing.department !== sp.department ||
            existing.jobTitle !== sp.jobTitle ||
            existing.isActive !== sp.isActive
          ) {
            existing.fullName = sp.fullName;
            existing.department = sp.department;
            existing.jobTitle = sp.jobTitle;
            existing.isActive = sp.isActive;
            existing.updatedAt = sp.updatedAt || nowIso;
            appliedCount += 1;
          }
        }
      }
    }

    if (Array.isArray(bundle.leaves)) {
      for (const l of bundle.leaves) {
        if (!l?.id) continue;
        if (!admin && l.userId !== authUser.id) continue;
        const existing = store.leaves.find((x) => x.id === l.id);
        if (!existing) {
          store.leaves.push({
            id: l.id,
            userId: l.userId,
            employeeName: l.employeeName,
            employeeTitle: l.employeeTitle,
            department: l.department,
            startDate: l.startDate,
            returnDate: l.returnDate,
            reason: l.reason,
            notes: l.notes || '',
            status: l.status,
            reviewedBy: l.reviewedBy,
            reviewedByName: l.reviewedByName,
            reviewNotes: l.reviewNotes,
            reviewedAt: l.status === 'pending' ? null : l.updatedAt || nowIso,
            createdAt: l.createdAt || nowIso,
          });
          appliedCount += 1;
        } else if (existing.status !== l.status || existing.reviewNotes !== l.reviewNotes) {
          existing.status = l.status;
          existing.reviewedBy = l.reviewedBy;
          existing.reviewedByName = l.reviewedByName;
          existing.reviewNotes = l.reviewNotes;
          existing.reviewedAt = l.status === 'pending' ? null : l.updatedAt || nowIso;
          appliedCount += 1;
        }
      }
    }

    if (Array.isArray(bundle.expenses)) {
      for (const e of bundle.expenses) {
        if (!e?.id) continue;
        if (!treasuryOrAdmin && e.requesterId !== authUser.id) continue;
        const existing = store.expenses.find((x) => x.id === e.id);
        if (!existing) {
          store.expenses.push({
            id: e.id,
            requesterId: e.requesterId,
            requesterName: e.requesterName,
            requesterRole: e.requesterRole,
            description: e.description,
            category: e.category,
            requestedAmount: e.requestedAmount,
            approvedAmount: e.approvedAmount,
            submissionDate: e.submissionDate,
            notes: e.notes || '',
            status: e.status,
            approvedBy: e.approvedBy,
            approvedByName: e.approvedByName,
            approvedAt: e.approvedBy ? e.updatedAt || nowIso : null,
            rejectionReason: e.rejectionReason,
            attachments: [],
            payment: null,
            createdAt: e.createdAt || nowIso,
            updatedAt: e.updatedAt || nowIso,
          });
          appliedCount += 1;
        } else if (existing.status !== e.status || existing.approvedAmount !== e.approvedAmount) {
          existing.status = e.status;
          existing.approvedAmount = e.approvedAmount;
          existing.approvedBy = e.approvedBy;
          existing.approvedByName = e.approvedByName;
          existing.rejectionReason = e.rejectionReason;
          existing.updatedAt = e.updatedAt || nowIso;
          appliedCount += 1;
        }
      }
    }

    if (treasuryOrAdmin && Array.isArray(bundle.payments)) {
      for (const p of bundle.payments) {
        if (!p?.id) continue;
        const exp = store.expenses.find((e) => e.id === p.expenseId);
        const existing = store.payments.find((x) => x.id === p.id);
        if (!existing) {
          const rec: PaymentRecord = {
            id: p.id,
            expenseId: p.expenseId,
            expenseDescription: exp?.description,
            expenseCategory: exp?.category,
            requesterName: exp?.requesterName,
            paidBy: p.paidBy,
            paidByName: p.paidByName,
            authorizedAmount: p.authorizedAmount,
            actualAmountPaid: p.actualAmountPaid,
            paymentDate: p.paymentDate,
            paymentMethod: p.paymentMethod,
            paymentReference: p.paymentReference,
            receiptFileName: p.receiptFileName,
            receiptDataUrl: null,
            notes: p.notes || '',
            verificationStatus: p.verificationStatus,
            discrepancyFlags: p.discrepancyFlags as DiscrepancyFlag[],
            verifiedBy: p.verifiedBy,
            verifiedByName: p.verifiedByName,
            verifiedAt: p.verifiedBy ? p.updatedAt || nowIso : null,
            verificationNotes: p.verificationNotes,
            createdAt: p.createdAt || nowIso,
          };
          store.payments.push(rec);
          if (exp) exp.payment = rec;
          appliedCount += 1;
        } else if (
          existing.verificationStatus !== p.verificationStatus ||
          existing.verificationNotes !== p.verificationNotes
        ) {
          existing.verificationStatus = p.verificationStatus;
          existing.verifiedBy = p.verifiedBy;
          existing.verifiedByName = p.verifiedByName;
          existing.verificationNotes = p.verificationNotes;
          appliedCount += 1;
        }
      }
    }

    if (Array.isArray(bundle.summons)) {
      for (const s of bundle.summons) {
        if (!s?.id) continue;
        if (!admin && s.recipientId !== authUser.id) continue;
        const existing = store.summons.find((x) => x.id === s.id);
        if (!existing) {
          store.summons.push({
            id: s.id,
            issuedBy: s.issuedBy,
            issuedByName: s.issuedByName,
            recipientId: s.recipientId,
            recipientName: s.recipientName,
            recipientRole: s.recipientRole,
            batchId: null,
            reason: s.reason,
            message: s.message,
            deadlineAt: null,
            status: s.status,
            createdAt: s.createdAt || nowIso,
            response:
              s.responseType && s.responseType !== 'none'
                ? {
                    id: createId('sres'),
                    responseType: s.responseType,
                    responseNote: s.responseNote,
                    respondedAt: s.updatedAt || nowIso,
                  }
                : null,
          });
          appliedCount += 1;
        } else if (existing.status !== s.status) {
          existing.status = s.status;
          if (s.responseType && s.responseType !== 'none') {
            existing.response = {
              id: existing.response?.id || createId('sres'),
              responseType: s.responseType,
              responseNote: s.responseNote,
              respondedAt: s.updatedAt || nowIso,
            };
          }
          appliedCount += 1;
        }
      }
    }

    if (Array.isArray(bundle.meetings)) {
      for (const m of bundle.meetings) {
        if (!m?.id) continue;
        if (!admin && m.requesterId !== authUser.id) continue;
        const existing = store.meetings.find((x) => x.id === m.id);
        if (!existing) {
          store.meetings.push({
            id: m.id,
            requesterId: m.requesterId,
            requesterName: m.requesterName,
            requesterRole: m.requesterRole,
            reason: m.reason,
            explanation: m.explanation || '',
            requestedDate: m.requestedDate,
            status: m.status,
            decisionNotes: m.decisionNotes,
            decidedBy: m.decidedBy,
            decidedByName: m.decidedByName,
            decidedAt: m.decidedBy ? m.updatedAt || nowIso : null,
            createdAt: m.createdAt || nowIso,
          });
          appliedCount += 1;
        } else if (existing.status !== m.status || existing.decisionNotes !== m.decisionNotes) {
          existing.status = m.status;
          existing.decisionNotes = m.decisionNotes;
          existing.decidedBy = m.decidedBy;
          existing.decidedByName = m.decidedByName;
          existing.decidedAt = m.decidedBy ? m.updatedAt || nowIso : null;
          appliedCount += 1;
        }
      }
    }

    if (admin && Array.isArray(bundle.maintenance)) {
      for (const m of bundle.maintenance) {
        if (!m?.id) continue;
        const existing = store.maintenance.find((x) => x.id === m.id);
        if (!existing) {
          store.maintenance.push({
            id: m.id,
            submittedBy: m.submittedBy,
            submittedByName: m.submittedByName,
            category: m.category,
            itemDescription: m.itemDescription,
            estimatedCost: m.estimatedCost,
            actualCost: m.actualCost,
            receiptAvailable: m.receiptAvailable,
            receiptFileName: m.receiptFileName,
            receiptDataUrl: null,
            noReceiptReason: m.noReceiptReason,
            submissionDate: m.submissionDate,
            status: m.status,
            reviewedBy: m.reviewedBy,
            reviewedByName: m.reviewedByName,
            reviewNotes: m.reviewNotes,
            reviewedAt: m.reviewedBy ? m.updatedAt || nowIso : null,
            createdAt: m.createdAt || nowIso,
          });
          appliedCount += 1;
        } else if (existing.status !== m.status || existing.reviewNotes !== m.reviewNotes) {
          existing.status = m.status;
          existing.reviewedBy = m.reviewedBy;
          existing.reviewedByName = m.reviewedByName;
          existing.reviewNotes = m.reviewNotes;
          appliedCount += 1;
        }
      }
    }

    if (appliedCount > 0) {
      saveStore(store, 'cloud_sync');
    }
    return { appliedCount } as T;
  }

  throw new StaticHttpError(`Unsupported static API endpoint: ${method} ${pathname}`, 404);
}

export async function getStaticDownloadFile(
  rawPath: string,
  options: RequestInit = {}
): Promise<{ content: string; mimeType: string; fileName: string }> {
  const url = new URL(rawPath, 'https://imc.local');
  const pathname = url.pathname;
  const store = getStore();
  const authUser = requireAuthUser(store, options);

  if (pathname === '/api/audit-logs/export') {
    requireAdminUser(authUser);
    const header = ['ID', 'Timestamp', 'Actor', 'Role', 'Action', 'Module', 'Record'].join(',');
    const lines = store.auditLogs.map((l) =>
      [
        l.id,
        l.createdAt,
        `"${l.userName.replace(/"/g, '""')}"`,
        l.userRole,
        l.action,
        l.module,
        `"${l.affectedRecord.replace(/"/g, '""')}"`,
      ].join(',')
    );
    return {
      content: [header, ...lines].join('\n'),
      mimeType: 'text/csv;charset=utf-8',
      fileName: 'imc_audit_trail.csv',
    };
  }

  const backupMatch = pathname.match(/^\/api\/admin\/backups\/([^/]+)\/download$/);
  if (backupMatch) {
    requireTechAdvisorUser(authUser);
    const bkpId = decodeURIComponent(backupMatch[1]);
    const backup = store.backups.find((b) => b.id === bkpId);
    if (!backup) {
      throw new StaticHttpError('Backup snapshot not found.', 404);
    }
    return {
      content: backup.snapshotJson,
      mimeType: 'application/json;charset=utf-8',
      fileName: `${backup.backupName}.json`,
    };
  }

  throw new StaticHttpError('Download resource not found.', 404);
}
