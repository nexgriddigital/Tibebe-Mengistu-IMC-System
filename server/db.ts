import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { UserRole } from '../src/shared/types.ts';

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'imc.db');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      description TEXT NOT NULL,
      default_permissions_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('principal', 'tech_advisor', 'receptionist', 'employee')),
      department TEXT NOT NULL,
      job_title TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      avatar_url TEXT,
      password_hash TEXT NOT NULL DEFAULT '',
      password_salt TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      is_hidden_from_directory INTEGER NOT NULL DEFAULT 0,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      custom_permissions_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_login_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
    CREATE INDEX IF NOT EXISTS idx_users_active ON users(is_active);
    CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('direct', 'oversight')),
      title TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversation_participants (
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_read_at TEXT,
      PRIMARY KEY (conversation_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id),
      body TEXT NOT NULL,
      attachment_name TEXT,
      attachment_type TEXT,
      attachment_data_url TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);

    CREATE TABLE IF NOT EXISTS leave_requests (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      start_date TEXT NOT NULL,
      return_date TEXT NOT NULL,
      reason TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
      reviewed_by TEXT REFERENCES users(id),
      review_notes TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_leave_user ON leave_requests(user_id, status);

    CREATE TABLE IF NOT EXISTS expense_requests (
      id TEXT PRIMARY KEY,
      requester_id TEXT NOT NULL REFERENCES users(id),
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      requested_amount REAL NOT NULL CHECK (requested_amount > 0),
      approved_amount REAL,
      submission_date TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK (status IN ('pending_approval', 'approved', 'rejected', 'awaiting_payment', 'paid', 'payment_verification_required')),
      approved_by TEXT REFERENCES users(id),
      approved_at TEXT,
      rejection_reason TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_expense_status ON expense_requests(status);
    CREATE INDEX IF NOT EXISTS idx_expense_requester ON expense_requests(requester_id);

    CREATE TABLE IF NOT EXISTS expense_attachments (
      id TEXT PRIMARY KEY,
      expense_id TEXT NOT NULL REFERENCES expense_requests(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      file_type TEXT NOT NULL,
      file_data_url TEXT NOT NULL,
      uploaded_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payment_records (
      id TEXT PRIMARY KEY,
      expense_id TEXT NOT NULL UNIQUE REFERENCES expense_requests(id) ON DELETE CASCADE,
      paid_by TEXT NOT NULL REFERENCES users(id),
      authorized_amount REAL NOT NULL,
      actual_amount_paid REAL NOT NULL CHECK (actual_amount_paid > 0),
      payment_date TEXT NOT NULL,
      payment_method TEXT NOT NULL,
      payment_reference TEXT NOT NULL DEFAULT '',
      receipt_file_name TEXT,
      receipt_data_url TEXT,
      notes TEXT NOT NULL DEFAULT '',
      verification_status TEXT NOT NULL CHECK (verification_status IN ('verified', 'flagged', 'pending_review')),
      discrepancy_flags_json TEXT NOT NULL DEFAULT '[]',
      verified_by TEXT REFERENCES users(id),
      verified_at TEXT,
      verification_notes TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_payment_verification ON payment_records(verification_status);
    CREATE INDEX IF NOT EXISTS idx_payment_reference ON payment_records(payment_reference);

    CREATE TABLE IF NOT EXISTS summons (
      id TEXT PRIMARY KEY,
      issued_by TEXT NOT NULL REFERENCES users(id),
      recipient_id TEXT NOT NULL REFERENCES users(id),
      batch_id TEXT,
      reason TEXT NOT NULL,
      message TEXT NOT NULL,
      deadline_at TEXT,
      status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'delayed_10m', 'delayed_15m')),
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_summons_recipient ON summons(recipient_id, status);

    CREATE TABLE IF NOT EXISTS summons_responses (
      id TEXT PRIMARY KEY,
      summons_id TEXT NOT NULL UNIQUE REFERENCES summons(id) ON DELETE CASCADE,
      respondent_id TEXT NOT NULL REFERENCES users(id),
      response_type TEXT NOT NULL CHECK (response_type IN ('accepted', 'request_10_min', 'request_15_min')),
      response_note TEXT,
      responded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS meeting_requests (
      id TEXT PRIMARY KEY,
      requester_id TEXT NOT NULL REFERENCES users(id),
      reason TEXT NOT NULL,
      explanation TEXT NOT NULL DEFAULT '',
      requested_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected', 'clarification_requested')),
      decision_notes TEXT,
      decided_by TEXT REFERENCES users(id),
      decided_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_meeting_requester ON meeting_requests(requester_id, status);

    CREATE TABLE IF NOT EXISTS technical_maintenance_records (
      id TEXT PRIMARY KEY,
      submitted_by TEXT NOT NULL REFERENCES users(id),
      category TEXT NOT NULL,
      item_description TEXT NOT NULL,
      estimated_cost REAL NOT NULL CHECK (estimated_cost >= 0),
      actual_cost REAL,
      receipt_available INTEGER NOT NULL DEFAULT 0,
      receipt_file_name TEXT,
      receipt_data_url TEXT,
      no_receipt_reason TEXT,
      submission_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'completed')),
      reviewed_by TEXT REFERENCES users(id),
      review_notes TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      related_module TEXT NOT NULL,
      related_id TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      action TEXT NOT NULL,
      module TEXT NOT NULL,
      affected_record TEXT NOT NULL,
      previous_value_json TEXT,
      new_value_json TEXT,
      metadata_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_module ON audit_logs(module, user_role);

    CREATE TRIGGER IF NOT EXISTS prevent_audit_update
    BEFORE UPDATE ON audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'Audit logs are immutable and cannot be modified');
    END;

    CREATE TRIGGER IF NOT EXISTS prevent_audit_delete
    BEFORE DELETE ON audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'Audit logs are immutable and cannot be deleted');
    END;

    CREATE TABLE IF NOT EXISTS system_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_backups (
      id TEXT PRIMARY KEY,
      created_by TEXT NOT NULL REFERENCES users(id),
      backup_name TEXT NOT NULL,
      record_counts_json TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  const userColumns = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!userColumns.some((col) => col.name === 'username')) {
    db.exec("ALTER TABLE users ADD COLUMN username TEXT NOT NULL DEFAULT ''");
  }

  seedInitialData();

  // Safe idempotent migration for pre-existing databases with previous seeded values
  const legacyTechHash =
    '3c3445d389f0598f33912c3097e8fe9479640c0e73b05542b3e05a34aa451c1d42d5e513e9e5441a35acc587184545faad960c3df0a66af6d3a0a6207cc3882c';
  const newTechHash =
    '201862616910152c2759bde6c786580a3f5d3242692ea86c5618ba7c31195120c8ac0b3d60396d2b4c3955c03a98392a0ed89ec6e5b7a82f72d91390745ab56c';
  const newTechSalt = '22e47c84fd4f649e94050bb1bacb6c24';

  const techRow = db
    .prepare('SELECT id, email, password_hash FROM users WHERE id = ?')
    .get('usr_tech_advisor') as { id: string; email: string; password_hash: string } | undefined;
  if (
    techRow &&
    (techRow.email === 'techadvisor@tmauditors.et' ||
      !techRow.password_hash ||
      techRow.password_hash === legacyTechHash)
  ) {
    db.prepare(
      'UPDATE users SET username = ?, email = ?, full_name = ?, password_hash = ?, password_salt = ? WHERE id = ?'
    ).run(
      'Amanueal_G',
      'Amanuealhailu@gmail.com',
      'Amanueal Getahun',
      newTechHash,
      newTechSalt,
      'usr_tech_advisor'
    );
  }

  db.prepare(
    "UPDATE users SET is_hidden_from_directory = 0 WHERE id = 'usr_tech_advisor' OR role = 'tech_advisor'"
  ).run();
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
}

export function writeAuditLog(params: {
  userId: string;
  userName: string;
  userRole: UserRole | 'system';
  action: string;
  module: string;
  affectedRecord: string;
  previousValue?: Record<string, unknown> | null;
  newValue?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}): void {
  const stmt = db.prepare(`
    INSERT INTO audit_logs (
      id, user_id, user_name, user_role, action, module, affected_record,
      previous_value_json, new_value_json, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    newId('aud'),
    params.userId,
    params.userName,
    params.userRole,
    params.action,
    params.module,
    params.affectedRecord,
    params.previousValue ? JSON.stringify(params.previousValue) : null,
    params.newValue ? JSON.stringify(params.newValue) : null,
    params.metadata ? JSON.stringify(params.metadata) : null,
    new Date().toISOString()
  );
}

function seedInitialData(): void {
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (userCount > 0) {
    return;
  }

  const now = new Date();
  const daysAgo = (d: number, hours = 9): string => {
    const dt = new Date(now.getTime() - d * 86400000);
    dt.setHours(hours, 15, 0, 0);
    return dt.toISOString();
  };

  const insertRole = db.prepare(
    'INSERT OR IGNORE INTO roles (id, label, description, default_permissions_json) VALUES (?, ?, ?, ?)'
  );
  insertRole.run(
    'principal',
    'Principal',
    'Managing Partner with full organizational, financial, and audit oversight.',
    JSON.stringify(['*'])
  );
  insertRole.run(
    'tech_advisor',
    'Tech Advisor',
    'Unrestricted Super Administrator responsible for systems, security, and full operations.',
    JSON.stringify(['*', 'system_admin', 'database_admin', 'backups'])
  );
  insertRole.run(
    'receptionist',
    'Receptionist',
    'Administrative coordination, front desk communications, and authorized payment disbursement.',
    JSON.stringify(['communications', 'payment_processing', 'leave_request', 'meeting_request'])
  );
  insertRole.run(
    'employee',
    'Employee',
    'Audit practitioner with communications, leave, summons response, and meeting request access.',
    JSON.stringify(['communications', 'leave_request', 'summons_response', 'meeting_request'])
  );

  const insertConfig = db.prepare(
    'INSERT OR IGNORE INTO system_config (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)'
  );
  insertConfig.run('firm_name', 'Tibebe Mengistu Authorized Auditors', 'system', now.toISOString());
  insertConfig.run('currency_code', 'ETB', 'system', now.toISOString());
  insertConfig.run('employee_to_employee_messaging', 'true', 'system', now.toISOString());
  insertConfig.run('require_receipt_threshold_etb', '500', 'system', now.toISOString());
  insertConfig.run('fiscal_year', '2026', 'system', now.toISOString());
  insertConfig.run('bootstrap_completed', '1', 'system', now.toISOString());
  insertConfig.run('maintenance_mode', 'false', 'system', now.toISOString());

  const insertUser = db.prepare(`
    INSERT INTO users (
      id, username, email, full_name, role, department, job_title, phone, avatar_url,
      password_hash, password_salt, is_active, is_hidden_from_directory, must_change_password,
      custom_permissions_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 0, ?, ?, ?)
  `);

  insertUser.run(
    'usr_principal',
    'Tibebe_M',
    'principal@tmauditors.et',
    'Tibebe Mengistu',
    'principal',
    'Executive Office',
    'Managing Partner & Principal',
    '+251 91 120 4400',
    '/src/assets/images/avatar_principal_tibebe_1796663036269.jpg',
    'b4d7a229467d70e5f9e57c0a5b8f5c76731a2023563b90169a64c417f366ef519495be90fd3508eb6ff6dae17e68e053da1a38717950bb51a7f9cb3c6c3cddfa',
    '463e8dd6b9f71dc6a42a85e9bda97b3c',
    0,
    '[]',
    daysAgo(90),
    daysAgo(1)
  );

  insertUser.run(
    'usr_tech_advisor',
    'Amanueal_G',
    'Amanuealhailu@gmail.com',
    'Amanueal Getahun',
    'tech_advisor',
    'Systems & Security',
    'Chief Technology Advisor',
    '+251 91 199 8800',
    null,
    '201862616910152c2759bde6c786580a3f5d3242692ea86c5618ba7c31195120c8ac0b3d60396d2b4c3955c03a98392a0ed89ec6e5b7a82f72d91390745ab56c',
    '22e47c84fd4f649e94050bb1bacb6c24',
    0,
    '["*"]',
    daysAgo(90),
    daysAgo(1)
  );

  insertUser.run(
    'usr_receptionist',
    'Selamawit_B',
    'selamawit@tmauditors.et',
    'Selamawit Bekele',
    'receptionist',
    'Administration & Treasury',
    'Executive Receptionist & Payment Officer',
    '+251 91 134 7721',
    '/src/assets/images/avatar_receptionist_selamawit_1796663036588.jpg',
    '',
    '',
    0,
    '[]',
    daysAgo(75),
    daysAgo(2)
  );

  insertUser.run(
    'usr_dawit',
    'Dawit_H',
    'dawit@tmauditors.et',
    'Dawit Haile',
    'employee',
    'Statutory Audit',
    'Senior Certified Auditor',
    '+251 91 145 9012',
    '/src/assets/images/avatar_auditor_dawit_1796663036113.jpg',
    '',
    '',
    0,
    '[]',
    daysAgo(60),
    daysAgo(3)
  );

  insertUser.run(
    'usr_mekdes',
    'Mekdes_G',
    'mekdes@tmauditors.et',
    'Mekdes Girma',
    'employee',
    'Tax & Regulatory Assurance',
    'Senior Tax Auditor',
    '+251 91 178 3340',
    '/src/assets/images/avatar_auditor_mekdes_1796663035789.jpg',
    '',
    '',
    0,
    '[]',
    daysAgo(55),
    daysAgo(2)
  );

  insertUser.run(
    'usr_yohannes',
    'Yohannes_A',
    'yohannes@tmauditors.et',
    'Yohannes Alemu',
    'employee',
    'Statutory Audit',
    'Audit Associate',
    '+251 91 205 6611',
    null,
    '',
    '',
    0,
    '[]',
    daysAgo(40),
    daysAgo(4)
  );

  insertUser.run(
    'usr_tigist',
    'Tigist_K',
    'tigist@tmauditors.et',
    'Tigist Kebede',
    'employee',
    'Forensic & Risk Advisory',
    'Forensic Audit Analyst',
    '+251 91 219 4508',
    null,
    '',
    '',
    0,
    '[]',
    daysAgo(32),
    daysAgo(1)
  );

  // Seed Leave Requests
  const insertLeave = db.prepare(`
    INSERT INTO leave_requests (id, user_id, start_date, return_date, reason, notes, status, reviewed_by, review_notes, reviewed_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertLeave.run(
    'lv_001',
    'usr_dawit',
    '2026-12-14',
    '2026-12-16',
    'Professional Certification Exam (ACCA)',
    'Sitting final Strategic Business Reporting exam in Addis Ababa.',
    'pending',
    null,
    null,
    null,
    daysAgo(1, 10)
  );
  insertLeave.run(
    'lv_002',
    'usr_mekdes',
    '2026-12-01',
    '2026-12-03',
    'Annual Leave',
    'Family travel out of city; client audit files handed over to Dawit.',
    'approved',
    'usr_principal',
    'Approved. Ensure tax filing checklist is synced prior to departure.',
    daysAgo(7, 14),
    daysAgo(9, 11)
  );
  insertLeave.run(
    'lv_003',
    'usr_yohannes',
    '2026-11-22',
    '2026-11-24',
    'Medical Appointment',
    'Scheduled specialist follow-up.',
    'approved',
    'usr_principal',
    'Approved.',
    daysAgo(16, 9),
    daysAgo(17, 15)
  );
  insertLeave.run(
    'lv_004',
    'usr_tigist',
    '2026-11-18',
    '2026-11-20',
    'Personal Leave',
    'Requested during peak statutory closing week.',
    'rejected',
    'usr_principal',
    'Deferred until Q4 client audit engagement sign-off completes.',
    daysAgo(20, 16),
    daysAgo(21, 10)
  );

  // Seed Expense Requests & Payment Records
  const insertExpense = db.prepare(`
    INSERT INTO expense_requests (
      id, requester_id, description, category, requested_amount, approved_amount,
      submission_date, notes, status, approved_by, approved_at, rejection_reason, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // 1. Paid & Verified
  insertExpense.run(
    'exp_001',
    'usr_dawit',
    'Client Field Audit Transport — Bole & Hawassa Engagement',
    'Field Travel & Per Diem',
    18500,
    18500,
    '2026-11-19',
    'Round-trip transport and field audit accommodation.',
    'paid',
    'usr_principal',
    daysAgo(16, 11),
    null,
    daysAgo(18, 9),
    daysAgo(15, 16)
  );
  // 2. Awaiting Payment (authorized by Principal, awaiting Receptionist payment)
  insertExpense.run(
    'exp_002',
    'usr_mekdes',
    'Ethiopian Revenues & Customs Statutory Reference Compendium',
    'Audit Reference & Compliance',
    7400,
    7400,
    '2026-12-03',
    'Updated 2026 tax proclamation bound volumes for audit library.',
    'awaiting_payment',
    'usr_principal',
    daysAgo(2, 13),
    null,
    daysAgo(4, 10),
    daysAgo(2, 13)
  );
  // 3. Payment Verification Required (amount discrepancy / missing receipt test case)
  insertExpense.run(
    'exp_003',
    'usr_receptionist',
    'Executive Boardroom Stationery & Audit Seal Supplies',
    'Office & Stationery',
    4200,
    4000,
    '2026-11-28',
    'Official audit binding covers, archival folders, and firm seals.',
    'payment_verification_required',
    'usr_principal',
    daysAgo(8, 10),
    null,
    daysAgo(9, 14),
    daysAgo(6, 15)
  );
  // 4. Pending Approval
  insertExpense.run(
    'exp_004',
    'usr_tigist',
    'Forensic Data Extraction Software License Renewal',
    'Audit Software & Tools',
    24500,
    null,
    '2026-12-06',
    'Annual seat license for forensic ledger sampling.',
    'pending_approval',
    null,
    null,
    null,
    daysAgo(1, 11),
    daysAgo(1, 11)
  );
  // 5. Rejected
  insertExpense.run(
    'exp_005',
    'usr_yohannes',
    'External Catering for Internal Team Workshop',
    'Staff & Hospitality',
    11200,
    null,
    '2026-11-12',
    'Half-day team lunch request.',
    'rejected',
    'usr_principal',
    daysAgo(24, 15),
    'Exceeds standard internal workshop hospitality cap; resubmit under approved vendor.',
    daysAgo(25, 11),
    daysAgo(24, 15)
  );

  // Seed Payments
  const insertPayment = db.prepare(`
    INSERT INTO payment_records (
      id, expense_id, paid_by, authorized_amount, actual_amount_paid, payment_date,
      payment_method, payment_reference, receipt_file_name, receipt_data_url, notes,
      verification_status, discrepancy_flags_json, verified_by, verified_at, verification_notes, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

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

  insertPayment.run(
    'pay_001',
    'exp_001',
    'usr_receptionist',
    18500,
    18500,
    '2026-11-22',
    'Bank Transfer (CBE)',
    'CBE-TXN-2026-88412',
    'cbe_voucher_88412.svg',
    sampleReceiptSvg,
    'Disbursed via Commercial Bank of Ethiopia corporate account.',
    'verified',
    '[]',
    'usr_principal',
    daysAgo(14, 10),
    'Receipt verified against bank statement.',
    daysAgo(15, 16)
  );

  insertPayment.run(
    'pay_002',
    'exp_003',
    'usr_receptionist',
    4000,
    4350,
    '2026-12-01',
    'Petty Cash',
    'PC-2026-119',
    null,
    null,
    'Vendor charged delivery surcharge; receipt pending from supplier.',
    'flagged',
    JSON.stringify(['AMOUNT_DISCREPANCY', 'MISSING_RECEIPT']),
    null,
    null,
    null,
    daysAgo(6, 15)
  );

  // Seed Summons
  const insertSummons = db.prepare(`
    INSERT INTO summons (id, issued_by, recipient_id, batch_id, reason, message, deadline_at, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertSummons.run(
    'sum_001',
    'usr_principal',
    'usr_dawit',
    null,
    'Statutory Audit File Sign-Off',
    'Please bring the Awash Manufacturing working papers to the Principal office.',
    daysAgo(0, 14),
    'pending',
    daysAgo(0, 8)
  );
  insertSummons.run(
    'sum_002',
    'usr_principal',
    'usr_receptionist',
    null,
    'Monthly Petty Cash Reconciliation',
    'Review outstanding payment vouchers and bank transfer confirmations.',
    daysAgo(2, 16),
    'accepted',
    daysAgo(2, 11)
  );
  db.prepare(`
    INSERT INTO summons_responses (id, summons_id, respondent_id, response_type, response_note, responded_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    'sres_001',
    'sum_002',
    'usr_receptionist',
    'accepted',
    'On my way with the petty cash ledger.',
    daysAgo(2, 11)
  );

  // Seed Meeting Requests
  const insertMeeting = db.prepare(`
    INSERT INTO meeting_requests (id, requester_id, reason, explanation, requested_date, status, decision_notes, decided_by, decided_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertMeeting.run(
    'mtg_001',
    'usr_mekdes',
    'Client Tax Assessment Dispute Briefing',
    'Need Principal review on VAT reconciliation findings before issuing draft management letter.',
    '2026-12-08',
    'pending',
    null,
    null,
    null,
    daysAgo(1, 13)
  );
  insertMeeting.run(
    'mtg_002',
    'usr_receptionist',
    'Q4 Treasury & Vendor Schedule Alignment',
    'Coordinate scheduled audit supply disbursements.',
    '2026-12-04',
    'accepted',
    'Confirmed for 10:30 AM in Executive Office.',
    'usr_principal',
    daysAgo(4, 15),
    daysAgo(5, 9)
  );

  // Seed Technical Maintenance Expense Records
  const insertMaint = db.prepare(`
    INSERT INTO technical_maintenance_records (
      id, submitted_by, category, item_description, estimated_cost, actual_cost,
      receipt_available, receipt_file_name, receipt_data_url, no_receipt_reason,
      submission_date, status, reviewed_by, review_notes, reviewed_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertMaint.run(
    'mnt_001',
    'usr_tech_advisor',
    'Hardware Replacement',
    '8 GB RAM DDR4 ECC Module (Audit Workstation #4)',
    10000,
    10000,
    0,
    null,
    null,
    'Receipt unavailable — sourced from certified urgent parts vendor on Bole Road.',
    '2026-12-02',
    'approved',
    'usr_principal',
    'Approved for workstation reliability.',
    daysAgo(3, 14),
    daysAgo(5, 10)
  );
  insertMaint.run(
    'mnt_002',
    'usr_tech_advisor',
    'Software & Security',
    'Encrypted Offsite Backup Storage Subscription (Annual)',
    15600,
    15600,
    1,
    'backup_invoice_2026.svg',
    sampleReceiptSvg,
    null,
    '2026-11-25',
    'completed',
    'usr_principal',
    'Verified annual infrastructure renewal.',
    daysAgo(10, 11),
    daysAgo(12, 9)
  );

  // Seed Conversations & Messages
  db.prepare(`
    INSERT INTO conversations (id, type, title, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run('conv_001', 'direct', null, 'usr_principal', daysAgo(3, 9), daysAgo(0, 9));
  db.prepare(`
    INSERT INTO conversation_participants (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)
  `).run('conv_001', 'usr_principal', daysAgo(0, 9));
  db.prepare(`
    INSERT INTO conversation_participants (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)
  `).run('conv_001', 'usr_dawit', daysAgo(1, 16));

  db.prepare(`
    INSERT INTO messages (id, conversation_id, sender_id, body, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    'msg_001',
    'conv_001',
    'usr_principal',
    'Dawit, please upload the signed Awash Manufacturing management representation letter once finalized.',
    daysAgo(1, 15)
  );
  db.prepare(`
    INSERT INTO messages (id, conversation_id, sender_id, body, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    'msg_002',
    'conv_001',
    'usr_dawit',
    'Understood, Principal. The partner sign-off sheet is ready and will be brought to your office shortly.',
    daysAgo(0, 8)
  );

  db.prepare(`
    INSERT INTO conversations (id, type, title, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run('conv_002', 'direct', null, 'usr_principal', daysAgo(2, 10), daysAgo(2, 12));
  db.prepare(`
    INSERT INTO conversation_participants (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)
  `).run('conv_002', 'usr_principal', daysAgo(2, 12));
  db.prepare(`
    INSERT INTO conversation_participants (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)
  `).run('conv_002', 'usr_receptionist', daysAgo(2, 12));
  db.prepare(`
    INSERT INTO messages (id, conversation_id, sender_id, body, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    'msg_003',
    'conv_002',
    'usr_principal',
    'Selamawit, please disburse the approved ETB 7,400.00 tax compendium expense and upload the transfer receipt.',
    daysAgo(2, 12)
  );

  // Seed Notifications
  const insertNotif = db.prepare(`
    INSERT INTO notifications (id, user_id, category, title, message, related_module, related_id, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertNotif.run(
    'ntf_001',
    'usr_principal',
    'expense',
    'New Expense Authorization Request',
    'Tigist Kebede submitted an expense for ETB 24,500.00 (Forensic Software Renewal).',
    'expense_management',
    'exp_004',
    0,
    daysAgo(1, 11)
  );
  insertNotif.run(
    'ntf_002',
    'usr_principal',
    'payment',
    'Payment Verification Flagged',
    'Payment for Stationery Supplies (ETB 4,350.00) flagged: amount discrepancy and missing receipt.',
    'payment_verification',
    'pay_002',
    0,
    daysAgo(6, 15)
  );
  insertNotif.run(
    'ntf_003',
    'usr_principal',
    'leave',
    'Pending Leave Request',
    'Dawit Haile requested leave from 2026-12-14 to 2026-12-16.',
    'leave_management',
    'lv_001',
    0,
    daysAgo(1, 10)
  );
  insertNotif.run(
    'ntf_004',
    'usr_dawit',
    'summons',
    'Executive Summons Received',
    'Principal Tibebe Mengistu summoned you: Statutory Audit File Sign-Off.',
    'summons',
    'sum_001',
    0,
    daysAgo(0, 8)
  );
  insertNotif.run(
    'ntf_005',
    'usr_receptionist',
    'payment',
    'Authorized Payment Instruction',
    'Expense exp_002 (ETB 7,400.00) is authorized and awaiting payment disbursement.',
    'payment_processing',
    'exp_002',
    0,
    daysAgo(2, 13)
  );

  // Seed initial immutable audit records
  writeAuditLog({
    userId: 'usr_principal',
    userName: 'Tibebe Mengistu',
    userRole: 'principal',
    action: 'EXPENSE_AUTHORIZED',
    module: 'expense_management',
    affectedRecord: 'exp_002',
    previousValue: { status: 'pending_approval' },
    newValue: { status: 'awaiting_payment', approvedAmount: 7400 },
  });
  writeAuditLog({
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
  });
  writeAuditLog({
    userId: 'usr_tech_advisor',
    userName: 'Amanueal Getahun',
    userRole: 'tech_advisor',
    action: 'MAINTENANCE_EXPENSE_LOGGED',
    module: 'technical_maintenance',
    affectedRecord: 'mnt_001',
    newValue: { item: '8 GB RAM DDR4 ECC Module', estimatedCost: 10000, receiptAvailable: false },
  });
}
