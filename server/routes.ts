import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, newId, writeAuditLog } from './db.ts';
import {
  checkPasscodeForUser,
  getSetupState,
  hashPassword,
  recordLoginAudit,
  requireAdmin,
  requireAuth,
  requireTechAdvisor,
  signToken,
  toPublicUser,
  verifyPassword,
} from './auth.ts';
import type { AuthenticatedRequest, DbUserRow } from './auth.ts';
import { broadcastEvent, emitToAllAdmins, emitToUser, getOnlineUserIds } from './ws.ts';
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
} from '../src/shared/rules.ts';
import type {
  AuditLogRecord,
  ExpenseRequestRecord,
  LeaveRequestRecord,
  LocalSyncExportBundle,
  MaintenanceExpenseRecord,
  MeetingRequestRecord,
  NavModuleId,
  PaymentRecord,
  RemoteSyncBundle,
  SummonsRecord,
  SummonsResponseType,
  UserRecord,
  UserRole,
} from '../src/shared/types.ts';

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
  'application/pdf',
  'text/plain',
]);

function validateAttachment(
  fileName?: string | null,
  fileType?: string | null,
  dataUrl?: string | null
): string | null {
  if (!dataUrl) return null;
  if (typeof dataUrl !== 'string' || dataUrl.length > 3_000_000) {
    return 'Attachment exceeds maximum allowed size (2MB).';
  }
  if (!dataUrl.startsWith('data:')) {
    return 'Invalid attachment format.';
  }
  const mime = (fileType || '').toLowerCase();
  if (mime && !ALLOWED_MIME_TYPES.has(mime)) {
    return 'Unsupported file type. Allowed: PNG, JPEG, WEBP, PDF, TXT.';
  }
  if (fileName && fileName.length > 200) {
    return 'Attachment file name is too long.';
  }
  return null;
}

function getConfigValue(key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM system_config WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : fallback;
}

function createNotification(params: {
  userId: string;
  category: string;
  title: string;
  message: string;
  relatedModule: NavModuleId;
  relatedId?: string | null;
}): void {
  const id = newId('ntf');
  const createdAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO notifications (id, user_id, category, title, message, related_module, related_id, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    id,
    params.userId,
    params.category,
    params.title,
    params.message,
    params.relatedModule,
    params.relatedId ?? null,
    createdAt
  );
  emitToUser(params.userId, {
    type: 'notification:new',
    notification: {
      id,
      userId: params.userId,
      category: params.category,
      title: params.title,
      message: params.message,
      relatedModule: params.relatedModule,
      relatedId: params.relatedId ?? null,
      isRead: false,
      createdAt,
    },
  });
}

function notifyAdmins(params: {
  category: string;
  title: string;
  message: string;
  relatedModule: NavModuleId;
  relatedId?: string | null;
  excludeUserId?: string;
}): void {
  const admins = db
    .prepare("SELECT id FROM users WHERE role IN ('principal', 'tech_advisor') AND is_active = 1")
    .all() as Array<{ id: string }>;
  for (const admin of admins) {
    if (params.excludeUserId && admin.id === params.excludeUserId) continue;
    createNotification({ ...params, userId: admin.id });
  }
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  // ==================== AUTHENTICATION & BOOTSTRAP ====================

  router.get('/auth/status', (_req, res) => {
    const setup = getSetupState();
    res.json({
      ...setup,
      firmName: getConfigValue('firm_name', 'Tibebe Mengistu Authorized Auditors'),
      maintenanceMode: getConfigValue('maintenance_mode', 'false') === 'true',
    });
  });

  router.post('/auth/bootstrap', (req, res) => {
    const setup = getSetupState();
    if (!setup.needsSetup) {
      res.status(409).json({ error: 'Initial organizational setup has already been completed.' });
      return;
    }

    const { principalPassword, techAdvisorPassword, staffPassword } = req.body as {
      principalPassword?: string;
      techAdvisorPassword?: string;
      staffPassword?: string;
    };

    if (
      !principalPassword ||
      principalPassword.length < 8 ||
      !techAdvisorPassword ||
      techAdvisorPassword.length < 8 ||
      !staffPassword ||
      staffPassword.length < 8
    ) {
      res.status(400).json({
        error: 'All initial passwords (Principal, Tech Advisor, and Staff) must be at least 8 characters.',
      });
      return;
    }

    if (principalPassword === techAdvisorPassword) {
      res.status(400).json({
        error: 'Principal and Tech Advisor must have distinct administrative passwords.',
      });
      return;
    }

    const pCreds = hashPassword(principalPassword);
    const tCreds = hashPassword(techAdvisorPassword);
    const now = new Date().toISOString();

    const runBootstrap = db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?').run(
        pCreds.hash,
        pCreds.salt,
        now,
        'usr_principal'
      );
      db.prepare('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?').run(
        tCreds.hash,
        tCreds.salt,
        now,
        'usr_tech_advisor'
      );

      const staffRows = db
        .prepare("SELECT id FROM users WHERE role IN ('receptionist', 'employee')")
        .all() as Array<{ id: string }>;
      for (const row of staffRows) {
        const sCreds = hashPassword(staffPassword);
        db.prepare('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?').run(
          sCreds.hash,
          sCreds.salt,
          now,
          row.id
        );
      }

      db.prepare(`
        INSERT INTO system_config (key, value, updated_by, updated_at)
        VALUES ('bootstrap_completed', '1', 'system', ?)
        ON CONFLICT(key) DO UPDATE SET value = '1', updated_by = 'system', updated_at = excluded.updated_at
      `).run(now);

      writeAuditLog({
        userId: 'system',
        userName: 'Organization Provisioning',
        userRole: 'system',
        action: 'INITIAL_SYSTEM_BOOTSTRAP',
        module: 'authentication',
        affectedRecord: 'organization_accounts',
        metadata: { staffProvisioned: staffRows.length },
      });
    });

    runBootstrap();
    res.json({ ok: true });
  });

  router.post('/auth/login', (req, res) => {
    const { identifier, email, password, portal } = req.body as {
      identifier?: string;
      email?: string;
      password?: string;
      portal?: 'standard' | 'tech_advisor';
    };

    const loginId = (identifier || email || '').trim();
    if (!loginId || !password) {
      res.status(400).json({ error: 'Username or email and password are required.' });
      return;
    }

    const setup = getSetupState();
    if (setup.needsSetup) {
      res.status(409).json({ error: 'Please complete first-run organizational setup before signing in.' });
      return;
    }

    const row = db
      .prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE OR username = ? COLLATE NOCASE')
      .get(loginId, loginId) as DbUserRow | undefined;

    if (!row || !checkPasscodeForUser(row, password)) {
      res.status(401).json({ error: 'Invalid username/email or password.' });
      return;
    }

    if (row.is_active !== 1) {
      res.status(403).json({ error: 'Your account has been deactivated. Contact an administrator.' });
      return;
    }

    if (portal === 'tech_advisor' && row.role !== 'tech_advisor') {
      res.status(403).json({ error: 'This portal is restricted to the Tech Advisor Super Administrator.' });
      return;
    }

    const maintenanceMode = getConfigValue('maintenance_mode', 'false') === 'true';
    if (maintenanceMode && !isAdminRole(row.role)) {
      res.status(503).json({ error: 'System is currently in scheduled maintenance mode.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, row.id);
    const updatedRow = db.prepare('SELECT * FROM users WHERE id = ?').get(row.id) as DbUserRow;
    const publicUser = toPublicUser(updatedRow);
    const token = signToken(publicUser.id, publicUser.role);

    recordLoginAudit(publicUser, portal || 'standard');
    res.json({ token, user: publicUser });
  });

  router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.authUser });
  });

  router.post('/auth/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const { currentPassword, newPassword } = req.body as {
      currentPassword?: string;
      newPassword?: string;
    };

    if (!currentPassword || !newPassword || newPassword.length < 8) {
      res.status(400).json({ error: 'Current password and a new password (min 8 chars) are required.' });
      return;
    }

    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(authUser.id) as DbUserRow;
    if (!verifyPassword(currentPassword, row.password_hash, row.password_salt) && !checkPasscodeForUser(row, currentPassword)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    const { hash, salt } = hashPassword(newPassword);
    const now = new Date().toISOString();
    db.prepare(
      'UPDATE users SET password_hash = ?, password_salt = ?, must_change_password = 0, updated_at = ? WHERE id = ?'
    ).run(hash, salt, now, authUser.id);

    writeAuditLog({
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'PASSWORD_RESET_SELF',
      module: 'authentication',
      affectedRecord: authUser.id,
    });

    res.json({ ok: true });
  });

  // ==================== DASHBOARD OVERVIEW ====================

  router.get('/dashboard/overview', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const isAdmin = isAdminRole(user.role);

    const totalEmployees = (
      db.prepare("SELECT COUNT(*) as c FROM users WHERE role != 'tech_advisor'").get() as { c: number }
    ).c;
    const activeEmployees = (
      db.prepare("SELECT COUNT(*) as c FROM users WHERE role != 'tech_advisor' AND is_active = 1").get() as {
        c: number;
      }
    ).c;

    const pendingLeaves = isAdmin
      ? (db.prepare("SELECT COUNT(*) as c FROM leave_requests WHERE status = 'pending'").get() as { c: number }).c
      : (
          db
            .prepare("SELECT COUNT(*) as c FROM leave_requests WHERE user_id = ? AND status = 'pending'")
            .get(user.id) as { c: number }
        ).c;
    const approvedLeaves = isAdmin
      ? (db.prepare("SELECT COUNT(*) as c FROM leave_requests WHERE status = 'approved'").get() as { c: number }).c
      : (
          db
            .prepare("SELECT COUNT(*) as c FROM leave_requests WHERE user_id = ? AND status = 'approved'")
            .get(user.id) as { c: number }
        ).c;

    const pendingExpenses = isAdmin || user.role === 'receptionist'
      ? (db.prepare("SELECT COUNT(*) as c FROM expense_requests WHERE status = 'pending_approval'").get() as {
          c: number;
        }).c
      : (
          db
            .prepare("SELECT COUNT(*) as c FROM expense_requests WHERE requester_id = ? AND status = 'pending_approval'")
            .get(user.id) as { c: number }
        ).c;

    const awaitingPaymentCount = (
      db.prepare("SELECT COUNT(*) as c FROM expense_requests WHERE status = 'awaiting_payment'").get() as {
        c: number;
      }
    ).c;
    const awaitingPaymentTotalEtb = (
      db
        .prepare("SELECT COALESCE(SUM(approved_amount), 0) as s FROM expense_requests WHERE status = 'awaiting_payment'")
        .get() as { s: number }
    ).s;

    const completedPaymentsCount = (
      db.prepare("SELECT COUNT(*) as c FROM expense_requests WHERE status = 'paid'").get() as { c: number }
    ).c;
    const completedPaymentsTotalEtb = (
      db
        .prepare("SELECT COALESCE(SUM(actual_amount_paid), 0) as s FROM payment_records WHERE verification_status = 'verified'")
        .get() as { s: number }
    ).s;

    const flaggedPaymentsCount = (
      db
        .prepare("SELECT COUNT(*) as c FROM payment_records WHERE verification_status = 'flagged'")
        .get() as { c: number }
    ).c;

    const unreadMessages = (
      db
        .prepare(`
          SELECT COUNT(*) as c FROM messages m
          JOIN conversation_participants cp ON cp.conversation_id = m.conversation_id
          WHERE cp.user_id = ? AND m.sender_id != ?
            AND (cp.last_read_at IS NULL OR m.created_at > cp.last_read_at)
        `)
        .get(user.id, user.id) as { c: number }
    ).c;

    const pendingMeetings = isAdmin
      ? (db.prepare("SELECT COUNT(*) as c FROM meeting_requests WHERE status = 'pending'").get() as { c: number }).c
      : (
          db
            .prepare("SELECT COUNT(*) as c FROM meeting_requests WHERE requester_id = ? AND status = 'pending'")
            .get(user.id) as { c: number }
        ).c;

    const activeSummons = isAdmin
      ? (db.prepare("SELECT COUNT(*) as c FROM summons WHERE status = 'pending'").get() as { c: number }).c
      : (
          db
            .prepare("SELECT COUNT(*) as c FROM summons WHERE recipient_id = ? AND status = 'pending'")
            .get(user.id) as { c: number }
        ).c;

    const maintenanceTotalEtb = (
      db
        .prepare("SELECT COALESCE(SUM(COALESCE(actual_cost, estimated_cost)), 0) as s FROM technical_maintenance_records")
        .get() as { s: number }
    ).s;

    // Recent activity feed from audit logs
    const activityRows = isAdmin
      ? db
          .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 12')
          .all()
      : db
          .prepare('SELECT * FROM audit_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 10')
          .all(user.id);

    // Monthly financial chart data from actual expense & payment records
    const expensesByMonth = db
      .prepare(`
        SELECT substr(submission_date, 1, 7) as month,
               COALESCE(SUM(requested_amount), 0) as requested,
               COALESCE(SUM(CASE WHEN status IN ('awaiting_payment', 'paid', 'payment_verification_required') THEN approved_amount ELSE 0 END), 0) as authorized
        FROM expense_requests
        GROUP BY substr(submission_date, 1, 7)
        ORDER BY month ASC
      `)
      .all() as Array<{ month: string; requested: number; authorized: number }>;

    const paymentsByMonth = db
      .prepare(`
        SELECT substr(payment_date, 1, 7) as month,
               COALESCE(SUM(actual_amount_paid), 0) as paid
        FROM payment_records
        GROUP BY substr(payment_date, 1, 7)
        ORDER BY month ASC
      `)
      .all() as Array<{ month: string; paid: number }>;

    const monthSet = new Set<string>([
      ...expensesByMonth.map((e) => e.month),
      ...paymentsByMonth.map((p) => p.month),
    ]);
    const financialSeries = Array.from(monthSet)
      .sort()
      .map((month) => {
        const e = expensesByMonth.find((x) => x.month === month);
        const p = paymentsByMonth.find((x) => x.month === month);
        return {
          month,
          requested: e?.requested ?? 0,
          authorized: e?.authorized ?? 0,
          paid: p?.paid ?? 0,
        };
      });

    const leaveByStatus = db
      .prepare('SELECT status, COUNT(*) as count FROM leave_requests GROUP BY status')
      .all() as Array<{ status: string; count: number }>;

    const expenseByCategory = db
      .prepare(`
        SELECT category, COUNT(*) as count, COALESCE(SUM(requested_amount), 0) as total
        FROM expense_requests
        GROUP BY category
        ORDER BY total DESC
      `)
      .all() as Array<{ category: string; count: number; total: number }>;

    res.json({
      stats: {
        totalEmployees,
        activeEmployees,
        pendingLeaves,
        approvedLeaves,
        pendingExpenses,
        awaitingPaymentCount,
        awaitingPaymentTotalEtb,
        completedPaymentsCount,
        completedPaymentsTotalEtb,
        flaggedPaymentsCount,
        unreadMessages,
        pendingMeetings,
        activeSummons,
        maintenanceTotalEtb,
      },
      activityFeed: activityRows,
      charts: {
        financialSeries,
        leaveByStatus,
        expenseByCategory,
      },
    });
  });

  // ==================== USER & DIRECTORY MANAGEMENT ====================

  router.get('/users', requireAuth, (req: AuthenticatedRequest, res) => {
    const authUser = req.authUser!;
    const includeHidden = req.query.includeHidden === '1' && authUser.role === 'tech_advisor';
    const rows = db.prepare('SELECT * FROM users ORDER BY created_at ASC').all() as DbUserRow[];
    const allUsers = rows.map(toPublicUser);
    const visible = filterVisibleDirectoryUsers(allUsers, authUser.role, includeHidden);
    const onlineIds = new Set(getOnlineUserIds());
    res.json({
      users: visible.map((u) => ({ ...u, isOnline: onlineIds.has(u.id) })),
    });
  });

  router.post('/users', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const { username, email, fullName, role, department, jobTitle, phone, password } = req.body as {
      username?: string;
      email?: string;
      fullName?: string;
      role?: UserRole;
      department?: string;
      jobTitle?: string;
      phone?: string;
      password?: string;
    };

    if (!email || !fullName || !role || !department || !jobTitle || !password) {
      res.status(400).json({ error: 'All required fields including initial password must be provided.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Initial password must be at least 8 characters.' });
      return;
    }
    if (!['employee', 'receptionist', 'principal', 'tech_advisor'].includes(role)) {
      res.status(400).json({ error: 'Invalid role selected.' });
      return;
    }
    if (role === 'tech_advisor' && actor.role !== 'tech_advisor') {
      res.status(403).json({ error: 'Only the Tech Advisor may provision a Tech Advisor account.' });
      return;
    }
    if (role === 'principal' && actor.role !== 'tech_advisor') {
      res.status(403).json({ error: 'Only the Tech Advisor may provision an additional Principal account.' });
      return;
    }

    const trimmedEmail = email.trim().toLowerCase();
    const existingEmail = db
      .prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE')
      .get(trimmedEmail);
    if (existingEmail) {
      res.status(409).json({ error: 'An account with this email address already exists.' });
      return;
    }

    const cleanParts = fullName
      .trim()
      .replace(/[^a-zA-Z0-9\s]/g, '')
      .split(/\s+/)
      .filter(Boolean);
    const baseUsername = (
      (username || '').trim().replace(/\s+/g, '_') ||
      (cleanParts.length >= 2
        ? `${cleanParts[0]}_${cleanParts[cleanParts.length - 1][0].toUpperCase()}`
        : cleanParts[0] || newId('User'))
    );

    if (username && username.trim()) {
      const existingUser = db
        .prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE')
        .get(baseUsername);
      if (existingUser) {
        res.status(409).json({ error: 'An account with this username already exists.' });
        return;
      }
    }

    let resolvedUsername = baseUsername;
    let suffix = 2;
    while (db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(resolvedUsername)) {
      resolvedUsername = `${baseUsername}_${suffix}`;
      suffix += 1;
    }

    const id = newId('usr');
    const now = new Date().toISOString();
    const { hash, salt } = hashPassword(password);
    const isHidden = 0;

    db.prepare(`
      INSERT INTO users (
        id, username, email, full_name, role, department, job_title, phone,
        password_hash, password_salt, is_active, is_hidden_from_directory,
        must_change_password, custom_permissions_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, '[]', ?, ?)
    `).run(
      id,
      resolvedUsername,
      trimmedEmail,
      fullName.trim(),
      role,
      department.trim(),
      jobTitle.trim(),
      (phone || '').trim(),
      hash,
      salt,
      isHidden,
      now,
      now
    );

    const createdRow = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as DbUserRow;
    const createdUser = toPublicUser(createdRow);

    writeAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      userRole: actor.role,
      action: 'USER_CREATED',
      module: 'employees',
      affectedRecord: id,
      newValue: {
        username: createdUser.username,
        email: createdUser.email,
        fullName: createdUser.fullName,
        role: createdUser.role,
        department: createdUser.department,
      },
    });

    createNotification({
      userId: id,
      category: 'admin',
      title: 'Welcome to IMC Platform',
      message: `Your ${role} account has been provisioned by ${actor.fullName}.`,
      relatedModule: 'settings',
      relatedId: id,
    });

    broadcastEvent({ type: 'data:refresh', module: 'employees' });
    res.status(201).json({ user: createdUser });
  });

  router.patch('/users/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const targetId = String(req.params.id);
    const targetRow = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as DbUserRow | undefined;
    if (!targetRow) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }

    const target = toPublicUser(targetRow);
    const isSelfProfileUpdate = actor.id === target.id && !req.body.role && req.body.isActive === undefined && !req.body.customPermissions;

    if (!isSelfProfileUpdate) {
      const check = canModifyUserAccount(actor.role, actor.id, target);
      if (!check.allowed) {
        res.status(403).json({ error: check.reason });
        return;
      }
      if (req.body.isActive !== undefined && req.body.isActive === false) {
        const delCheck = canDeleteOrDeactivateUser(actor.role, actor.id, target);
        if (!delCheck.allowed) {
          res.status(403).json({ error: delCheck.reason });
          return;
        }
      }
      if (req.body.role && req.body.role !== target.role) {
        if (target.role === 'tech_advisor') {
          res.status(403).json({ error: 'Tech Advisor Super Administrator role cannot be downgraded.' });
          return;
        }
        if (req.body.role === 'tech_advisor' && actor.role !== 'tech_advisor') {
          res.status(403).json({ error: 'Only Tech Advisor can assign Tech Advisor role.' });
          return;
        }
      }
    }

    const fullName = typeof req.body.fullName === 'string' ? req.body.fullName.trim() : target.fullName;
    const department =
      isAdminRole(actor.role) && typeof req.body.department === 'string'
        ? req.body.department.trim()
        : target.department;
    const jobTitle =
      isAdminRole(actor.role) && typeof req.body.jobTitle === 'string'
        ? req.body.jobTitle.trim()
        : target.jobTitle;
    const phone = typeof req.body.phone === 'string' ? req.body.phone.trim() : target.phone;
    const role: UserRole =
      isAdminRole(actor.role) && typeof req.body.role === 'string' ? (req.body.role as UserRole) : target.role;
    const isActive =
      isAdminRole(actor.role) && typeof req.body.isActive === 'boolean' ? req.body.isActive : target.isActive;
    const customPermissions =
      actor.role === 'tech_advisor' && Array.isArray(req.body.customPermissions)
        ? (req.body.customPermissions as string[])
        : target.customPermissions;

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE users
      SET full_name = ?, department = ?, job_title = ?, phone = ?, role = ?, is_active = ?,
          custom_permissions_json = ?, updated_at = ?
      WHERE id = ?
    `).run(
      fullName,
      department,
      jobTitle,
      phone,
      role,
      isActive ? 1 : 0,
      JSON.stringify(customPermissions),
      now,
      targetId
    );

    const updated = toPublicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as DbUserRow);

    writeAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      userRole: actor.role,
      action: isActive !== target.isActive ? (isActive ? 'ACCOUNT_ACTIVATED' : 'ACCOUNT_DEACTIVATED') : 'USER_UPDATED',
      module: 'employees',
      affectedRecord: targetId,
      previousValue: {
        fullName: target.fullName,
        role: target.role,
        department: target.department,
        isActive: target.isActive,
      },
      newValue: {
        fullName: updated.fullName,
        role: updated.role,
        department: updated.department,
        isActive: updated.isActive,
      },
    });

    if (isActive !== target.isActive) {
      createNotification({
        userId: targetId,
        category: 'admin',
        title: isActive ? 'Account Activated' : 'Account Deactivated',
        message: `Your account status was updated by ${actor.fullName}.`,
        relatedModule: 'settings',
        relatedId: targetId,
      });
    }

    broadcastEvent({ type: 'data:refresh', module: 'employees' });
    res.json({ user: updated });
  });

  router.post('/users/:id/reset-password', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const targetId = String(req.params.id);
    const { newPassword } = req.body as { newPassword?: string };
    if (!newPassword || newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }

    const targetRow = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as DbUserRow | undefined;
    if (!targetRow) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const check = canModifyUserAccount(actor.role, actor.id, {
      id: targetRow.id,
      role: targetRow.role,
    });
    if (!check.allowed) {
      res.status(403).json({ error: check.reason });
      return;
    }

    const { hash, salt } = hashPassword(newPassword);
    db.prepare(
      'UPDATE users SET password_hash = ?, password_salt = ?, must_change_password = 1, updated_at = ? WHERE id = ?'
    ).run(hash, salt, new Date().toISOString(), targetId);

    writeAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      userRole: actor.role,
      action: 'PASSWORD_RESET_BY_ADMIN',
      module: 'employees',
      affectedRecord: targetId,
    });

    createNotification({
      userId: targetId,
      category: 'admin',
      title: 'Password Reset by Administrator',
      message: `${actor.fullName} reset your account password. Please update it in Settings.`,
      relatedModule: 'settings',
      relatedId: targetId,
    });

    res.json({ ok: true });
  });

  router.delete('/users/:id', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const targetId = String(req.params.id);
    const targetRow = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as DbUserRow | undefined;
    if (!targetRow) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }

    const target = toPublicUser(targetRow);
    const check = canDeleteOrDeactivateUser(actor.role, actor.id, target);
    if (!check.allowed) {
      res.status(403).json({ error: check.reason || 'This account cannot be removed.' });
      return;
    }

    const now = new Date().toISOString();

    db.transaction(() => {
      db.prepare('UPDATE leave_requests SET reviewed_by = NULL WHERE reviewed_by = ?').run(targetId);
      db.prepare('UPDATE expense_requests SET approved_by = NULL WHERE approved_by = ?').run(targetId);
      db.prepare('UPDATE payment_records SET verified_by = NULL WHERE verified_by = ?').run(targetId);
      db.prepare('UPDATE meeting_requests SET decided_by = NULL WHERE decided_by = ?').run(targetId);
      db.prepare('UPDATE technical_maintenance_records SET reviewed_by = NULL WHERE reviewed_by = ?').run(targetId);

      db.prepare('UPDATE payment_records SET paid_by = ? WHERE paid_by = ?').run(actor.id, targetId);
      db.prepare('UPDATE expense_attachments SET uploaded_by = ? WHERE uploaded_by = ?').run(actor.id, targetId);
      db.prepare('UPDATE technical_maintenance_records SET submitted_by = ? WHERE submitted_by = ?').run(
        actor.id,
        targetId
      );
      db.prepare('UPDATE system_backups SET created_by = ? WHERE created_by = ?').run(actor.id, targetId);

      db.prepare(`
        DELETE FROM conversations
        WHERE type = 'direct'
          AND id IN (SELECT conversation_id FROM conversation_participants WHERE user_id = ?)
      `).run(targetId);
      db.prepare('UPDATE conversations SET created_by = ? WHERE created_by = ?').run(actor.id, targetId);
      db.prepare('DELETE FROM messages WHERE sender_id = ?').run(targetId);

      db.prepare('DELETE FROM summons_responses WHERE respondent_id = ?').run(targetId);
      db.prepare('DELETE FROM summons WHERE issued_by = ? OR recipient_id = ?').run(targetId, targetId);
      db.prepare('DELETE FROM meeting_requests WHERE requester_id = ?').run(targetId);
      db.prepare('DELETE FROM leave_requests WHERE user_id = ?').run(targetId);
      db.prepare('DELETE FROM expense_requests WHERE requester_id = ?').run(targetId);
      db.prepare('DELETE FROM notifications WHERE user_id = ?').run(targetId);

      db.prepare('DELETE FROM users WHERE id = ?').run(targetId);

      const deletedRaw = getConfigValue('deleted_user_ids', '[]');
      let deletedList: string[] = [];
      try {
        const parsed = JSON.parse(deletedRaw);
        if (Array.isArray(parsed)) {
          deletedList = parsed.filter((x): x is string => typeof x === 'string');
        }
      } catch {
        deletedList = [];
      }
      if (!deletedList.includes(targetId)) {
        deletedList.push(targetId);
      }
      db.prepare(`
        INSERT INTO system_config (key, value, updated_by, updated_at)
        VALUES ('deleted_user_ids', ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      `).run(JSON.stringify(deletedList.slice(-200)), actor.id, now);
    })();

    writeAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      userRole: actor.role,
      action: 'USER_REMOVED',
      module: 'employees',
      affectedRecord: targetId,
      previousValue: {
        username: target.username,
        fullName: target.fullName,
        email: target.email,
        role: target.role,
        department: target.department,
      },
    });

    broadcastEvent({ type: 'data:refresh', module: 'employees' });
    res.json({ ok: true, removedUserId: targetId });
  });

  // ==================== INTERNAL COMMUNICATIONS ====================

  router.get('/conversations', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const oversight = req.query.oversight === '1' && isAdminRole(user.role);
    const onlineSet = new Set(getOnlineUserIds());

    const convRows = oversight
      ? (db.prepare('SELECT * FROM conversations ORDER BY updated_at DESC').all() as Array<{
          id: string;
          type: 'direct' | 'oversight';
          title: string | null;
          updated_at: string;
        }>)
      : (db
          .prepare(`
            SELECT c.* FROM conversations c
            JOIN conversation_participants cp ON cp.conversation_id = c.id
            WHERE cp.user_id = ?
            ORDER BY c.updated_at DESC
          `)
          .all(user.id) as Array<{
          id: string;
          type: 'direct' | 'oversight';
          title: string | null;
          updated_at: string;
        }>);

    const summaries = convRows.map((c) => {
      const participants = db
        .prepare(`
          SELECT u.id, u.full_name, u.role, u.job_title, u.avatar_url, cp.last_read_at
          FROM conversation_participants cp
          JOIN users u ON u.id = cp.user_id
          WHERE cp.conversation_id = ?
        `)
        .all(c.id) as Array<{
        id: string;
        full_name: string;
        role: UserRole;
        job_title: string;
        avatar_url: string | null;
        last_read_at: string | null;
      }>;

      const lastMsg = db
        .prepare(`
          SELECT m.id, m.sender_id, u.full_name as sender_name, m.body, m.created_at, m.attachment_name
          FROM messages m
          JOIN users u ON u.id = m.sender_id
          WHERE m.conversation_id = ?
          ORDER BY m.created_at DESC
          LIMIT 1
        `)
        .get(c.id) as
        | {
            id: string;
            sender_id: string;
            sender_name: string;
            body: string;
            created_at: string;
            attachment_name: string | null;
          }
        | undefined;

      const selfPart = participants.find((p) => p.id === user.id);
      const unreadCount = selfPart
        ? (
            db
              .prepare(`
                SELECT COUNT(*) as c FROM messages
                WHERE conversation_id = ? AND sender_id != ?
                  AND (? IS NULL OR created_at > ?)
              `)
              .get(c.id, user.id, selfPart.last_read_at, selfPart.last_read_at) as { c: number }
          ).c
        : 0;

      return {
        id: c.id,
        type: c.type,
        title: c.title,
        participants: participants.map((p) => ({
          id: p.id,
          fullName: p.full_name,
          role: p.role,
          jobTitle: p.job_title,
          avatarUrl: p.avatar_url,
          isOnline: onlineSet.has(p.id),
        })),
        lastMessage: lastMsg
          ? {
              id: lastMsg.id,
              senderId: lastMsg.sender_id,
              senderName: lastMsg.sender_name,
              body: lastMsg.body,
              createdAt: lastMsg.created_at,
              hasAttachment: Boolean(lastMsg.attachment_name),
            }
          : null,
        unreadCount,
        updatedAt: c.updated_at,
      };
    });

    res.json({
      conversations: summaries,
      employeeToEmployeeEnabled: getConfigValue('employee_to_employee_messaging', 'true') === 'true',
    });
  });

  router.post('/conversations', requireAuth, (req: AuthenticatedRequest, res) => {
    const sender = req.authUser!;
    const { recipientId } = req.body as { recipientId?: string };
    if (!recipientId || recipientId === sender.id) {
      res.status(400).json({ error: 'Please select a valid recipient.' });
      return;
    }

    const recipientRow = db.prepare('SELECT * FROM users WHERE id = ? AND is_active = 1').get(recipientId) as
      | DbUserRow
      | undefined;
    if (!recipientRow) {
      res.status(404).json({ error: 'Recipient account not found or inactive.' });
      return;
    }

    const employeeToEmployeeEnabled = getConfigValue('employee_to_employee_messaging', 'true') === 'true';
    if (
      !canMessageUser({
        senderRole: sender.role,
        recipientRole: recipientRow.role,
        employeeToEmployeeEnabled,
      })
    ) {
      res.status(403).json({ error: 'Employee-to-employee direct messaging is currently disabled by policy.' });
      return;
    }

    // Reuse existing 1:1 direct conversation if present
    const existing = db
      .prepare(`
        SELECT c.id FROM conversations c
        JOIN conversation_participants cp1 ON cp1.conversation_id = c.id AND cp1.user_id = ?
        JOIN conversation_participants cp2 ON cp2.conversation_id = c.id AND cp2.user_id = ?
        WHERE c.type = 'direct'
        LIMIT 1
      `)
      .get(sender.id, recipientId) as { id: string } | undefined;

    if (existing) {
      res.json({ conversationId: existing.id });
      return;
    }

    const convId = newId('conv');
    const now = new Date().toISOString();
    db.transaction(() => {
      db.prepare(
        'INSERT INTO conversations (id, type, title, created_by, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?)'
      ).run(convId, 'direct', sender.id, now, now);
      db.prepare(
        'INSERT INTO conversation_participants (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)'
      ).run(convId, sender.id, now);
      db.prepare(
        'INSERT INTO conversation_participants (conversation_id, user_id, last_read_at) VALUES (?, ?, NULL)'
      ).run(convId, recipientId);
    })();

    res.status(201).json({ conversationId: convId });
  });

  router.get('/conversations/:id/messages', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const convId = String(req.params.id);

    const participant = db
      .prepare('SELECT * FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, user.id);

    if (!participant && !isAdminRole(user.role)) {
      res.status(403).json({ error: 'Access denied to this conversation.' });
      return;
    }

    const now = new Date().toISOString();
    if (participant) {
      db.prepare(
        'UPDATE conversation_participants SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?'
      ).run(now, convId, user.id);

      const otherParticipants = db
        .prepare('SELECT user_id FROM conversation_participants WHERE conversation_id = ? AND user_id != ?')
        .all(convId, user.id) as Array<{ user_id: string }>;
      for (const p of otherParticipants) {
        emitToUser(p.user_id, {
          type: 'message:read',
          conversationId: convId,
          readerId: user.id,
          readAt: now,
        });
      }
    }

    const participants = db
      .prepare('SELECT user_id, last_read_at FROM conversation_participants WHERE conversation_id = ?')
      .all(convId) as Array<{ user_id: string; last_read_at: string | null }>;

    const rows = db
      .prepare(`
        SELECT m.*, u.full_name as sender_name, u.role as sender_role
        FROM messages m
        JOIN users u ON u.id = m.sender_id
        WHERE m.conversation_id = ?
        ORDER BY m.created_at ASC
      `)
      .all(convId) as Array<{
      id: string;
      conversation_id: string;
      sender_id: string;
      sender_name: string;
      sender_role: UserRole;
      body: string;
      attachment_name: string | null;
      attachment_type: string | null;
      attachment_data_url: string | null;
      created_at: string;
    }>;

    const messages = rows.map((m) => ({
      id: m.id,
      conversationId: m.conversation_id,
      senderId: m.sender_id,
      senderName: m.sender_name,
      senderRole: m.sender_role,
      body: m.body,
      attachmentName: m.attachment_name,
      attachmentType: m.attachment_type,
      attachmentDataUrl: m.attachment_data_url,
      createdAt: m.created_at,
      readByUserIds: participants
        .filter((p) => p.user_id !== m.sender_id && p.last_read_at && p.last_read_at >= m.created_at)
        .map((p) => p.user_id),
    }));

    res.json({ messages });
  });

  router.post('/conversations/:id/messages', requireAuth, (req: AuthenticatedRequest, res) => {
    const sender = req.authUser!;
    const convId = String(req.params.id);
    const { body, attachmentName, attachmentType, attachmentDataUrl } = req.body as {
      body?: string;
      attachmentName?: string | null;
      attachmentType?: string | null;
      attachmentDataUrl?: string | null;
    };

    const participant = db
      .prepare('SELECT * FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, sender.id);
    if (!participant) {
      res.status(403).json({ error: 'Only conversation participants can post messages.' });
      return;
    }

    const trimmedBody = (body || '').trim();
    if (!trimmedBody && !attachmentDataUrl) {
      res.status(400).json({ error: 'Message text or attachment is required.' });
      return;
    }

    const attachmentError = validateAttachment(attachmentName, attachmentType, attachmentDataUrl);
    if (attachmentError) {
      res.status(400).json({ error: attachmentError });
      return;
    }

    const msgId = newId('msg');
    const now = new Date().toISOString();
    db.transaction(() => {
      db.prepare(`
        INSERT INTO messages (id, conversation_id, sender_id, body, attachment_name, attachment_type, attachment_data_url, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        msgId,
        convId,
        sender.id,
        trimmedBody || (attachmentName ? `Shared attachment: ${attachmentName}` : ''),
        attachmentName ?? null,
        attachmentType ?? null,
        attachmentDataUrl ?? null,
        now
      );
      db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, convId);
      db.prepare(
        'UPDATE conversation_participants SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?'
      ).run(now, convId, sender.id);
    })();

    const msgPayload = {
      id: msgId,
      conversationId: convId,
      senderId: sender.id,
      senderName: sender.fullName,
      senderRole: sender.role,
      body: trimmedBody || (attachmentName ? `Shared attachment: ${attachmentName}` : ''),
      attachmentName: attachmentName ?? null,
      attachmentType: attachmentType ?? null,
      attachmentDataUrl: attachmentDataUrl ?? null,
      createdAt: now,
      readByUserIds: [],
    };

    const recipients = db
      .prepare('SELECT user_id FROM conversation_participants WHERE conversation_id = ? AND user_id != ?')
      .all(convId, sender.id) as Array<{ user_id: string }>;

    for (const r of recipients) {
      emitToUser(r.user_id, { type: 'message:new', message: msgPayload });
      createNotification({
        userId: r.user_id,
        category: 'message',
        title: `New message from ${sender.fullName}`,
        message: trimmedBody.slice(0, 120) || `Sent attachment: ${attachmentName}`,
        relatedModule: 'communications',
        relatedId: convId,
      });
    }

    res.status(201).json({ message: msgPayload });
  });

  // ==================== LEAVE MANAGEMENT ====================

  router.get('/leaves', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const rows = isAdminRole(user.role)
      ? db
          .prepare(`
            SELECT l.*, u.full_name as employee_name, u.job_title as employee_title, u.department,
                   rev.full_name as reviewed_by_name
            FROM leave_requests l
            JOIN users u ON u.id = l.user_id
            LEFT JOIN users rev ON rev.id = l.reviewed_by
            ORDER BY l.created_at DESC
          `)
          .all()
      : db
          .prepare(`
            SELECT l.*, u.full_name as employee_name, u.job_title as employee_title, u.department,
                   rev.full_name as reviewed_by_name
            FROM leave_requests l
            JOIN users u ON u.id = l.user_id
            LEFT JOIN users rev ON rev.id = l.reviewed_by
            WHERE l.user_id = ?
            ORDER BY l.created_at DESC
          `)
          .all(user.id);

    res.json({
      leaves: (rows as Array<Record<string, unknown>>).map((r) => ({
        id: r.id,
        userId: r.user_id,
        employeeName: r.employee_name,
        employeeTitle: r.employee_title,
        department: r.department,
        startDate: r.start_date,
        returnDate: r.return_date,
        reason: r.reason,
        notes: r.notes,
        status: r.status,
        reviewedBy: r.reviewed_by,
        reviewedByName: r.reviewed_by_name,
        reviewNotes: r.review_notes,
        reviewedAt: r.reviewed_at,
        createdAt: r.created_at,
      })),
    });
  });

  router.post('/leaves', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { startDate, returnDate, reason, notes } = req.body as {
      startDate?: string;
      returnDate?: string;
      reason?: string;
      notes?: string;
    };

    const dateError = validateLeaveDates(startDate || '', returnDate || '');
    if (dateError) {
      res.status(400).json({ error: dateError });
      return;
    }
    if (!reason || reason.trim().length < 3) {
      res.status(400).json({ error: 'Please specify a reason for leave.' });
      return;
    }

    const id = newId('lv');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO leave_requests (id, user_id, start_date, return_date, reason, notes, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(id, user.id, startDate, returnDate, reason.trim(), (notes || '').trim(), now);

    writeAuditLog({
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'LEAVE_SUBMITTED',
      module: 'leave_management',
      affectedRecord: id,
      newValue: { startDate, returnDate, reason: reason.trim() },
    });

    notifyAdmins({
      category: 'leave',
      title: 'New Leave Request Submitted',
      message: `${user.fullName} requested leave from ${startDate} to ${returnDate} (${reason.trim()}).`,
      relatedModule: 'leave_management',
      relatedId: id,
      excludeUserId: user.id,
    });

    broadcastEvent({ type: 'data:refresh', module: 'leave_management' });
    res.status(201).json({ id });
  });

  router.patch('/leaves/:id/decision', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const id = String(req.params.id);
    const { decision, reviewNotes } = req.body as {
      decision?: 'approved' | 'rejected';
      reviewNotes?: string;
    };

    if (decision !== 'approved' && decision !== 'rejected') {
      res.status(400).json({ error: 'Decision must be approved or rejected.' });
      return;
    }

    const existing = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id) as
      | { id: string; user_id: string; status: string; start_date: string; return_date: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Leave request not found.' });
      return;
    }
    if (existing.status !== 'pending') {
      res.status(409).json({ error: 'This leave request has already been decided.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE leave_requests
      SET status = ?, reviewed_by = ?, review_notes = ?, reviewed_at = ?
      WHERE id = ?
    `).run(decision, actor.id, (reviewNotes || '').trim(), now, id);

    writeAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      userRole: actor.role,
      action: decision === 'approved' ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED',
      module: 'leave_management',
      affectedRecord: id,
      previousValue: { status: existing.status },
      newValue: { status: decision, reviewNotes: (reviewNotes || '').trim() },
    });

    createNotification({
      userId: existing.user_id,
      category: 'leave',
      title: decision === 'approved' ? 'Leave Request Approved' : 'Leave Request Rejected',
      message: `Your leave (${existing.start_date} to ${existing.return_date}) was ${decision} by ${actor.fullName}.`,
      relatedModule: 'leave_management',
      relatedId: id,
    });

    broadcastEvent({ type: 'data:refresh', module: 'leave_management' });
    res.json({ ok: true });
  });

  // ==================== EXPENSE MANAGEMENT & PAYMENTS ====================

  function hydrateExpenseRows(rows: Array<Record<string, unknown>>): ExpenseRequestRecord[] {
    return rows.map((r) => {
      const attachments = db
        .prepare('SELECT * FROM expense_attachments WHERE expense_id = ?')
        .all(r.id as string) as Array<Record<string, unknown>>;
      const paymentRow = db
        .prepare(`
          SELECT p.*, u1.full_name as paid_by_name, u2.full_name as verified_by_name
          FROM payment_records p
          JOIN users u1 ON u1.id = p.paid_by
          LEFT JOIN users u2 ON u2.id = p.verified_by
          WHERE p.expense_id = ?
        `)
        .get(r.id as string) as Record<string, unknown> | undefined;

      const payment: PaymentRecord | null = paymentRow
        ? {
            id: paymentRow.id as string,
            expenseId: paymentRow.expense_id as string,
            paidBy: paymentRow.paid_by as string,
            paidByName: paymentRow.paid_by_name as string,
            authorizedAmount: paymentRow.authorized_amount as number,
            actualAmountPaid: paymentRow.actual_amount_paid as number,
            paymentDate: paymentRow.payment_date as string,
            paymentMethod: paymentRow.payment_method as string,
            paymentReference: paymentRow.payment_reference as string,
            receiptFileName: paymentRow.receipt_file_name as string | null,
            receiptDataUrl: paymentRow.receipt_data_url as string | null,
            notes: paymentRow.notes as string,
            verificationStatus: paymentRow.verification_status as PaymentRecord['verificationStatus'],
            discrepancyFlags: JSON.parse((paymentRow.discrepancy_flags_json as string) || '[]'),
            verifiedBy: paymentRow.verified_by as string | null,
            verifiedByName: paymentRow.verified_by_name as string | null,
            verifiedAt: paymentRow.verified_at as string | null,
            verificationNotes: paymentRow.verification_notes as string | null,
            createdAt: paymentRow.created_at as string,
          }
        : null;

      return {
        id: r.id as string,
        requesterId: r.requester_id as string,
        requesterName: r.requester_name as string,
        requesterRole: r.requester_role as UserRole,
        description: r.description as string,
        category: r.category as string,
        requestedAmount: r.requested_amount as number,
        approvedAmount: r.approved_amount as number | null,
        submissionDate: r.submission_date as string,
        notes: r.notes as string,
        status: r.status as ExpenseRequestRecord['status'],
        approvedBy: r.approved_by as string | null,
        approvedByName: r.approved_by_name as string | null,
        approvedAt: r.approved_at as string | null,
        rejectionReason: r.rejection_reason as string | null,
        attachments: attachments.map((a) => ({
          id: a.id as string,
          expenseId: a.expense_id as string,
          fileName: a.file_name as string,
          fileType: a.file_type as string,
          fileDataUrl: a.file_data_url as string,
          uploadedBy: a.uploaded_by as string,
          createdAt: a.created_at as string,
        })),
        payment,
        createdAt: r.created_at as string,
        updatedAt: r.updated_at as string,
      };
    });
  }

  router.get('/expenses', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const canSeeAll = isAdminRole(user.role) || user.role === 'receptionist';
    const rows = canSeeAll
      ? db
          .prepare(`
            SELECT e.*, req.full_name as requester_name, req.role as requester_role,
                   app.full_name as approved_by_name
            FROM expense_requests e
            JOIN users req ON req.id = e.requester_id
            LEFT JOIN users app ON app.id = e.approved_by
            ORDER BY e.created_at DESC
          `)
          .all()
      : db
          .prepare(`
            SELECT e.*, req.full_name as requester_name, req.role as requester_role,
                   app.full_name as approved_by_name
            FROM expense_requests e
            JOIN users req ON req.id = e.requester_id
            LEFT JOIN users app ON app.id = e.approved_by
            WHERE e.requester_id = ?
            ORDER BY e.created_at DESC
          `)
          .all(user.id);

    res.json({ expenses: hydrateExpenseRows(rows as Array<Record<string, unknown>>) });
  });

  router.post('/expenses', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const {
      description,
      category,
      requestedAmount,
      submissionDate,
      notes,
      attachmentName,
      attachmentType,
      attachmentDataUrl,
    } = req.body as {
      description?: string;
      category?: string;
      requestedAmount?: number;
      submissionDate?: string;
      notes?: string;
      attachmentName?: string;
      attachmentType?: string;
      attachmentDataUrl?: string;
    };

    if (!description || description.trim().length < 3 || !category) {
      res.status(400).json({ error: 'Description and expense category are required.' });
      return;
    }
    const amt = Number(requestedAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      res.status(400).json({ error: 'Requested amount in ETB must be greater than zero.' });
      return;
    }

    const attError = validateAttachment(attachmentName, attachmentType, attachmentDataUrl);
    if (attError) {
      res.status(400).json({ error: attError });
      return;
    }

    const id = newId('exp');
    const now = new Date().toISOString();
    const subDate = submissionDate || now.slice(0, 10);

    db.transaction(() => {
      db.prepare(`
        INSERT INTO expense_requests (
          id, requester_id, description, category, requested_amount,
          submission_date, notes, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?, ?)
      `).run(id, user.id, description.trim(), category.trim(), amt, subDate, (notes || '').trim(), now, now);

      if (attachmentDataUrl && attachmentName) {
        db.prepare(`
          INSERT INTO expense_attachments (id, expense_id, file_name, file_type, file_data_url, uploaded_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(newId('att'), id, attachmentName, attachmentType || 'application/octet-stream', attachmentDataUrl, user.id, now);
      }

      writeAuditLog({
        userId: user.id,
        userName: user.fullName,
        userRole: user.role,
        action: 'EXPENSE_SUBMITTED',
        module: 'expense_management',
        affectedRecord: id,
        newValue: { description: description.trim(), category, requestedAmount: amt },
      });
    })();

    notifyAdmins({
      category: 'expense',
      title: 'New Expense Authorization Request',
      message: `${user.fullName} requested ETB ${amt.toLocaleString('en-US', { minimumFractionDigits: 2 })} for ${description.trim()}.`,
      relatedModule: 'expense_management',
      relatedId: id,
      excludeUserId: user.id,
    });

    broadcastEvent({ type: 'data:refresh', module: 'expense_management' });
    res.status(201).json({ id });
  });

  router.patch('/expenses/:id/authorize', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const id = String(req.params.id);
    const { decision, approvedAmount, rejectionReason } = req.body as {
      decision?: 'approve' | 'reject';
      approvedAmount?: number;
      rejectionReason?: string;
    };

    const existing = db.prepare('SELECT * FROM expense_requests WHERE id = ?').get(id) as
      | {
          id: string;
          requester_id: string;
          description: string;
          requested_amount: number;
          status: ExpenseRequestRecord['status'];
        }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Expense request not found.' });
      return;
    }

    const authCheck = canAuthorizeExpense(actor.role, actor.id, existing.requester_id, existing.status);
    if (!authCheck.allowed) {
      res.status(403).json({ error: authCheck.reason });
      return;
    }

    const now = new Date().toISOString();

    if (decision === 'approve') {
      const finalApprovedAmount =
        approvedAmount !== undefined && Number.isFinite(Number(approvedAmount)) && Number(approvedAmount) > 0
          ? Number(approvedAmount)
          : existing.requested_amount;

      // IMPORTANT FINANCIAL RULE: Approving sets status = 'awaiting_payment', NEVER 'paid'!
      db.prepare(`
        UPDATE expense_requests
        SET status = 'awaiting_payment', approved_amount = ?, approved_by = ?, approved_at = ?, updated_at = ?
        WHERE id = ?
      `).run(finalApprovedAmount, actor.id, now, now, id);

      writeAuditLog({
        userId: actor.id,
        userName: actor.fullName,
        userRole: actor.role,
        action: 'EXPENSE_AUTHORIZED',
        module: 'expense_management',
        affectedRecord: id,
        previousValue: { status: existing.status },
        newValue: { status: 'awaiting_payment', approvedAmount: finalApprovedAmount },
      });

      createNotification({
        userId: existing.requester_id,
        category: 'expense',
        title: 'Expense Authorized — Awaiting Payment',
        message: `Your expense "${existing.description}" (ETB ${finalApprovedAmount.toFixed(2)}) was authorized by ${actor.fullName} and routed to Treasury for payment.`,
        relatedModule: 'expense_history',
        relatedId: id,
      });

      const receptionists = db
        .prepare("SELECT id FROM users WHERE role = 'receptionist' AND is_active = 1")
        .all() as Array<{ id: string }>;
      for (const rec of receptionists) {
        createNotification({
          userId: rec.id,
          category: 'payment',
          title: 'New Authorized Payment Instruction',
          message: `Authorized payment of ETB ${finalApprovedAmount.toFixed(2)} for "${existing.description}" is ready for disbursement.`,
          relatedModule: 'payment_processing',
          relatedId: id,
        });
      }
    } else if (decision === 'reject') {
      if (!rejectionReason || rejectionReason.trim().length < 3) {
        res.status(400).json({ error: 'Please provide a rejection reason.' });
        return;
      }
      db.prepare(`
        UPDATE expense_requests
        SET status = 'rejected', approved_by = ?, approved_at = ?, rejection_reason = ?, updated_at = ?
        WHERE id = ?
      `).run(actor.id, now, rejectionReason.trim(), now, id);

      writeAuditLog({
        userId: actor.id,
        userName: actor.fullName,
        userRole: actor.role,
        action: 'EXPENSE_REJECTED',
        module: 'expense_management',
        affectedRecord: id,
        previousValue: { status: existing.status },
        newValue: { status: 'rejected', rejectionReason: rejectionReason.trim() },
      });

      createNotification({
        userId: existing.requester_id,
        category: 'expense',
        title: 'Expense Request Rejected',
        message: `Your expense "${existing.description}" was rejected: ${rejectionReason.trim()}`,
        relatedModule: 'expense_history',
        relatedId: id,
      });
    } else {
      res.status(400).json({ error: 'Decision must be approve or reject.' });
      return;
    }

    broadcastEvent({ type: 'data:refresh', module: 'expense_management' });
    res.json({ ok: true });
  });

  router.post('/expenses/:id/pay', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const expenseId = String(req.params.id);
    const {
      actualAmountPaid,
      paymentDate,
      paymentMethod,
      paymentReference,
      receiptFileName,
      receiptDataUrl,
      notes,
    } = req.body as {
      actualAmountPaid?: number;
      paymentDate?: string;
      paymentMethod?: string;
      paymentReference?: string;
      receiptFileName?: string | null;
      receiptDataUrl?: string | null;
      notes?: string;
    };

    const expense = db.prepare('SELECT * FROM expense_requests WHERE id = ?').get(expenseId) as
      | {
          id: string;
          requester_id: string;
          description: string;
          approved_amount: number | null;
          requested_amount: number;
          status: ExpenseRequestRecord['status'];
        }
      | undefined;

    if (!expense) {
      res.status(404).json({ error: 'Expense request not found.' });
      return;
    }

    const processCheck = canProcessPaymentForExpense(actor.role, expense.status);
    if (!processCheck.allowed) {
      res.status(403).json({ error: processCheck.reason });
      return;
    }

    const paidAmt = Number(actualAmountPaid);
    if (!Number.isFinite(paidAmt) || paidAmt <= 0) {
      res.status(400).json({ error: 'Actual amount paid must be greater than zero.' });
      return;
    }
    if (!paymentDate || !paymentMethod) {
      res.status(400).json({ error: 'Payment date and payment method are required.' });
      return;
    }

    const attError = validateAttachment(receiptFileName, null, receiptDataUrl);
    if (attError) {
      res.status(400).json({ error: attError });
      return;
    }

    const cleanRef = (paymentReference || '').trim();
    const existingRefCount = cleanRef
      ? (
          db
            .prepare('SELECT COUNT(*) as c FROM payment_records WHERE payment_reference = ?')
            .get(cleanRef) as { c: number }
        ).c
      : 0;

    const authorizedAmt = expense.approved_amount ?? expense.requested_amount;
    const evaluation = evaluatePaymentSubmission({
      authorizedAmount: authorizedAmt,
      actualAmountPaid: paidAmt,
      hasReceipt: Boolean(receiptDataUrl),
      existingReferenceCount: existingRefCount,
    });

    const paymentId = newId('pay');
    const now = new Date().toISOString();

    db.transaction(() => {
      db.prepare(`
        INSERT INTO payment_records (
          id, expense_id, paid_by, authorized_amount, actual_amount_paid,
          payment_date, payment_method, payment_reference, receipt_file_name, receipt_data_url,
          notes, verification_status, discrepancy_flags_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        paymentId,
        expenseId,
        actor.id,
        authorizedAmt,
        paidAmt,
        paymentDate,
        paymentMethod,
        cleanRef,
        receiptFileName ?? null,
        receiptDataUrl ?? null,
        (notes || '').trim(),
        evaluation.verificationStatus,
        JSON.stringify(evaluation.discrepancyFlags),
        now
      );

      db.prepare('UPDATE expense_requests SET status = ?, updated_at = ? WHERE id = ?').run(
        evaluation.expenseStatus,
        now,
        expenseId
      );

      writeAuditLog({
        userId: actor.id,
        userName: actor.fullName,
        userRole: actor.role,
        action:
          evaluation.verificationStatus === 'flagged'
            ? 'PAYMENT_RECORDED_FLAGGED'
            : 'PAYMENT_RECORDED',
        module: 'payment_verification',
        affectedRecord: paymentId,
        previousValue: { expenseStatus: expense.status },
        newValue: {
          expenseStatus: evaluation.expenseStatus,
          authorizedAmount: authorizedAmt,
          actualAmountPaid: paidAmt,
          paymentReference: cleanRef,
          flags: evaluation.discrepancyFlags,
        },
      });
    })();

    if (evaluation.verificationStatus === 'flagged') {
      notifyAdmins({
        category: 'payment',
        title: 'Payment Verification Required',
        message: `Payment for "${expense.description}" flagged (${evaluation.discrepancyFlags.join(', ')}).`,
        relatedModule: 'payment_verification',
        relatedId: paymentId,
      });
    } else {
      notifyAdmins({
        category: 'payment',
        title: 'Authorized Payment Completed',
        message: `${actor.fullName} completed payment of ETB ${paidAmt.toFixed(2)} for "${expense.description}".`,
        relatedModule: 'payment_verification',
        relatedId: paymentId,
        excludeUserId: actor.id,
      });
    }

    createNotification({
      userId: expense.requester_id,
      category: 'payment',
      title:
        evaluation.verificationStatus === 'flagged'
          ? 'Payment Recorded — Verification Pending'
          : 'Expense Payment Completed',
      message: `Payment of ETB ${paidAmt.toFixed(2)} for "${expense.description}" was recorded via ${paymentMethod}.`,
      relatedModule: 'expense_history',
      relatedId: expenseId,
    });

    broadcastEvent({ type: 'data:refresh', module: 'payment_verification' });
    res.status(201).json({
      paymentId,
      expenseStatus: evaluation.expenseStatus,
      verificationStatus: evaluation.verificationStatus,
      discrepancyFlags: evaluation.discrepancyFlags,
    });
  });

  router.get('/payments', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    if (!isAdminRole(user.role) && user.role !== 'receptionist') {
      res.status(403).json({ error: 'Access restricted to Administrators and Receptionist.' });
      return;
    }

    const rows = db
      .prepare(`
        SELECT p.*, e.description as expense_description, e.category as expense_category,
               e.status as expense_status, req.full_name as requester_name,
               u1.full_name as paid_by_name, u2.full_name as verified_by_name
        FROM payment_records p
        JOIN expense_requests e ON e.id = p.expense_id
        JOIN users req ON req.id = e.requester_id
        JOIN users u1 ON u1.id = p.paid_by
        LEFT JOIN users u2 ON u2.id = p.verified_by
        ORDER BY p.created_at DESC
      `)
      .all() as Array<Record<string, unknown>>;

    const payments: PaymentRecord[] = rows.map((p) => ({
      id: p.id as string,
      expenseId: p.expense_id as string,
      expenseDescription: p.expense_description as string,
      expenseCategory: p.expense_category as string,
      requesterName: p.requester_name as string,
      paidBy: p.paid_by as string,
      paidByName: p.paid_by_name as string,
      authorizedAmount: p.authorized_amount as number,
      actualAmountPaid: p.actual_amount_paid as number,
      paymentDate: p.payment_date as string,
      paymentMethod: p.payment_method as string,
      paymentReference: p.payment_reference as string,
      receiptFileName: p.receipt_file_name as string | null,
      receiptDataUrl: p.receipt_data_url as string | null,
      notes: p.notes as string,
      verificationStatus: p.verification_status as PaymentRecord['verificationStatus'],
      discrepancyFlags: JSON.parse((p.discrepancy_flags_json as string) || '[]'),
      verifiedBy: p.verified_by as string | null,
      verifiedByName: p.verified_by_name as string | null,
      verifiedAt: p.verified_at as string | null,
      verificationNotes: p.verification_notes as string | null,
      createdAt: p.created_at as string,
    }));

    const awaitingPayment = db
      .prepare(`
        SELECT e.*, u.full_name as requester_name
        FROM expense_requests e
        JOIN users u ON u.id = e.requester_id
        WHERE e.status = 'awaiting_payment'
        ORDER BY e.approved_at DESC
      `)
      .all();

    const exceptionReport = {
      missingReceipts: payments.filter((p) => p.discrepancyFlags.includes('MISSING_RECEIPT')),
      amountDiscrepancies: payments.filter((p) => p.discrepancyFlags.includes('AMOUNT_DISCREPANCY')),
      duplicateReferences: payments.filter((p) => p.discrepancyFlags.includes('DUPLICATE_REFERENCE')),
      awaitingPayment,
      awaitingVerification: payments.filter((p) => p.verificationStatus === 'flagged'),
    };

    res.json({ payments, exceptionReport });
  });

  router.patch('/payments/:id/verify', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const id = String(req.params.id);
    const { decision, verificationNotes } = req.body as {
      decision?: 'verify' | 'keep_flagged';
      verificationNotes?: string;
    };

    const payment = db.prepare('SELECT * FROM payment_records WHERE id = ?').get(id) as
      | { id: string; expense_id: string; verification_status: string; paid_by: string }
      | undefined;

    if (!payment) {
      res.status(404).json({ error: 'Payment record not found.' });
      return;
    }

    const now = new Date().toISOString();
    const notes = (verificationNotes || '').trim();

    if (decision === 'verify') {
      db.transaction(() => {
        db.prepare(`
          UPDATE payment_records
          SET verification_status = 'verified', verified_by = ?, verified_at = ?, verification_notes = ?
          WHERE id = ?
        `).run(actor.id, now, notes || 'Verified by administrator review.', id);

        db.prepare("UPDATE expense_requests SET status = 'paid', updated_at = ? WHERE id = ?").run(
          now,
          payment.expense_id
        );

        writeAuditLog({
          userId: actor.id,
          userName: actor.fullName,
          userRole: actor.role,
          action: 'PAYMENT_VERIFIED',
          module: 'payment_verification',
          affectedRecord: id,
          previousValue: { verificationStatus: payment.verification_status },
          newValue: { verificationStatus: 'verified', expenseStatus: 'paid', verificationNotes: notes },
        });
      })();

      createNotification({
        userId: payment.paid_by,
        category: 'payment',
        title: 'Payment Verification Cleared',
        message: `${actor.fullName} reviewed and verified payment ${id}.`,
        relatedModule: 'payment_processing',
        relatedId: id,
      });
    } else if (decision === 'keep_flagged') {
      db.prepare(`
        UPDATE payment_records
        SET verification_notes = ?, verified_by = ?, verified_at = ?
        WHERE id = ?
      `).run(notes || 'Additional documentation requested.', actor.id, now, id);

      writeAuditLog({
        userId: actor.id,
        userName: actor.fullName,
        userRole: actor.role,
        action: 'PAYMENT_REVIEW_REMARK',
        module: 'payment_verification',
        affectedRecord: id,
        newValue: { verificationNotes: notes },
      });

      createNotification({
        userId: payment.paid_by,
        category: 'payment',
        title: 'Payment Evidence Requested',
        message: `${actor.fullName} requested clarification on payment ${id}: ${notes}`,
        relatedModule: 'payment_processing',
        relatedId: id,
      });
    } else {
      res.status(400).json({ error: 'Invalid verification decision.' });
      return;
    }

    broadcastEvent({ type: 'data:refresh', module: 'payment_verification' });
    res.json({ ok: true });
  });

  // ==================== SUMMONS MANAGEMENT ====================

  router.get('/summons', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const rows = isAdminRole(user.role)
      ? db
          .prepare(`
            SELECT s.*, iss.full_name as issued_by_name, rec.full_name as recipient_name, rec.role as recipient_role,
                   sr.id as resp_id, sr.response_type, sr.response_note, sr.responded_at
            FROM summons s
            JOIN users iss ON iss.id = s.issued_by
            JOIN users rec ON rec.id = s.recipient_id
            LEFT JOIN summons_responses sr ON sr.summons_id = s.id
            ORDER BY s.created_at DESC
          `)
          .all()
      : db
          .prepare(`
            SELECT s.*, iss.full_name as issued_by_name, rec.full_name as recipient_name, rec.role as recipient_role,
                   sr.id as resp_id, sr.response_type, sr.response_note, sr.responded_at
            FROM summons s
            JOIN users iss ON iss.id = s.issued_by
            JOIN users rec ON rec.id = s.recipient_id
            LEFT JOIN summons_responses sr ON sr.summons_id = s.id
            WHERE s.recipient_id = ?
            ORDER BY s.created_at DESC
          `)
          .all(user.id);

    res.json({
      summons: (rows as Array<Record<string, unknown>>).map((s) => ({
        id: s.id,
        issuedBy: s.issued_by,
        issuedByName: s.issued_by_name,
        recipientId: s.recipient_id,
        recipientName: s.recipient_name,
        recipientRole: s.recipient_role,
        batchId: s.batch_id,
        reason: s.reason,
        message: s.message,
        deadlineAt: s.deadline_at,
        status: s.status,
        createdAt: s.created_at,
        response: s.resp_id
          ? {
              id: s.resp_id,
              responseType: s.response_type,
              responseNote: s.response_note,
              respondedAt: s.responded_at,
            }
          : null,
      })),
    });
  });

  router.post('/summons', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const { recipientIds, reason, message, deadlineAt } = req.body as {
      recipientIds?: string[];
      reason?: string;
      message?: string;
      deadlineAt?: string | null;
    };

    if (!Array.isArray(recipientIds) || recipientIds.length === 0) {
      res.status(400).json({ error: 'Select at least one recipient to summon.' });
      return;
    }
    if (!reason || reason.trim().length < 2 || !message || message.trim().length < 2) {
      res.status(400).json({ error: 'Summons reason and message are required.' });
      return;
    }

    const batchId = recipientIds.length > 1 ? newId('batch') : null;
    const now = new Date().toISOString();
    const createdIds: string[] = [];

    db.transaction(() => {
      for (const recId of recipientIds) {
        const recRow = db.prepare('SELECT id, full_name FROM users WHERE id = ? AND is_active = 1').get(recId) as
          | { id: string; full_name: string }
          | undefined;
        if (!recRow) continue;

        const id = newId('sum');
        createdIds.push(id);
        db.prepare(`
          INSERT INTO summons (id, issued_by, recipient_id, batch_id, reason, message, deadline_at, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
        `).run(id, actor.id, recRow.id, batchId, reason.trim(), message.trim(), deadlineAt || null, now);

        writeAuditLog({
          userId: actor.id,
          userName: actor.fullName,
          userRole: actor.role,
          action: 'SUMMONS_ISSUED',
          module: 'summons',
          affectedRecord: id,
          newValue: { recipientId: recRow.id, recipientName: recRow.full_name, reason: reason.trim() },
        });
      }
    })();

    for (let i = 0; i < createdIds.length; i++) {
      const recId = recipientIds[i];
      const sumId = createdIds[i];
      createNotification({
        userId: recId,
        category: 'summons',
        title: `Summons from ${actor.fullName}`,
        message: `${reason.trim()}: ${message.trim()}`,
        relatedModule: 'summons',
        relatedId: sumId,
      });
      emitToUser(recId, { type: 'summons:new', summonsId: sumId });
    }

    broadcastEvent({ type: 'data:refresh', module: 'summons' });
    res.status(201).json({ createdIds });
  });

  router.post('/summons/:id/respond', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const id = String(req.params.id);
    const { responseType, responseNote } = req.body as {
      responseType?: SummonsResponseType;
      responseNote?: string;
    };

    if (!responseType || !['accepted', 'request_10_min', 'request_15_min'].includes(responseType)) {
      res.status(400).json({ error: 'Invalid summons response option.' });
      return;
    }

    const summonsRow = db.prepare('SELECT * FROM summons WHERE id = ?').get(id) as
      | { id: string; issued_by: string; recipient_id: string; reason: string; status: string }
      | undefined;

    if (!summonsRow) {
      res.status(404).json({ error: 'Summons record not found.' });
      return;
    }
    if (summonsRow.recipient_id !== actor.id && actor.role !== 'tech_advisor') {
      res.status(403).json({ error: 'Only the summoned recipient may respond.' });
      return;
    }
    if (summonsRow.status !== 'pending') {
      res.status(409).json({ error: 'A response has already been recorded for this summons.' });
      return;
    }

    const nextStatus = getSummonsStatusFromResponse(responseType);
    const now = new Date().toISOString();

    db.transaction(() => {
      db.prepare(`
        INSERT INTO summons_responses (id, summons_id, respondent_id, response_type, response_note, responded_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(newId('sres'), id, actor.id, responseType, (responseNote || '').trim() || null, now);

      db.prepare('UPDATE summons SET status = ? WHERE id = ?').run(nextStatus, id);

      writeAuditLog({
        userId: actor.id,
        userName: actor.fullName,
        userRole: actor.role,
        action: 'SUMMONS_RESPONDED',
        module: 'summons',
        affectedRecord: id,
        previousValue: { status: summonsRow.status },
        newValue: { status: nextStatus, responseType },
      });
    })();

    const responseLabel =
      responseType === 'accepted'
        ? 'Accepted (attending immediately)'
        : responseType === 'request_10_min'
          ? 'Requested 10 additional minutes'
          : 'Requested 15 additional minutes';

    createNotification({
      userId: summonsRow.issued_by,
      category: 'summons',
      title: `Summons Response: ${actor.fullName}`,
      message: `${actor.fullName} responded to "${summonsRow.reason}": ${responseLabel}.`,
      relatedModule: 'summons',
      relatedId: id,
    });
    emitToAllAdmins({ type: 'summons:response', summonsId: id, status: nextStatus });
    broadcastEvent({ type: 'data:refresh', module: 'summons' });

    res.json({ ok: true, status: nextStatus });
  });

  // ==================== MEETING REQUESTS ====================

  router.get('/meetings', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const rows = isAdminRole(user.role)
      ? db
          .prepare(`
            SELECT m.*, u.full_name as requester_name, u.role as requester_role,
                   d.full_name as decided_by_name
            FROM meeting_requests m
            JOIN users u ON u.id = m.requester_id
            LEFT JOIN users d ON d.id = m.decided_by
            ORDER BY m.created_at DESC
          `)
          .all()
      : db
          .prepare(`
            SELECT m.*, u.full_name as requester_name, u.role as requester_role,
                   d.full_name as decided_by_name
            FROM meeting_requests m
            JOIN users u ON u.id = m.requester_id
            LEFT JOIN users d ON d.id = m.decided_by
            WHERE m.requester_id = ?
            ORDER BY m.created_at DESC
          `)
          .all(user.id);

    res.json({
      meetings: (rows as Array<Record<string, unknown>>).map((m) => ({
        id: m.id,
        requesterId: m.requester_id,
        requesterName: m.requester_name,
        requesterRole: m.requester_role,
        reason: m.reason,
        explanation: m.explanation,
        requestedDate: m.requested_date,
        status: m.status,
        decisionNotes: m.decision_notes,
        decidedBy: m.decided_by,
        decidedByName: m.decided_by_name,
        decidedAt: m.decided_at,
        createdAt: m.created_at,
      })),
    });
  });

  router.post('/meetings', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { reason, explanation, requestedDate } = req.body as {
      reason?: string;
      explanation?: string;
      requestedDate?: string;
    };

    if (!reason || reason.trim().length < 3 || !requestedDate) {
      res.status(400).json({ error: 'Meeting reason and requested date are required.' });
      return;
    }

    const id = newId('mtg');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO meeting_requests (id, requester_id, reason, explanation, requested_date, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'pending', ?)
    `).run(id, user.id, reason.trim(), (explanation || '').trim(), requestedDate, now);

    writeAuditLog({
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      action: 'MEETING_REQUESTED',
      module: 'meeting_requests',
      affectedRecord: id,
      newValue: { reason: reason.trim(), requestedDate },
    });

    notifyAdmins({
      category: 'meeting',
      title: 'New Principal Meeting Request',
      message: `${user.fullName} requested a meeting on ${requestedDate}: ${reason.trim()}.`,
      relatedModule: 'meeting_requests',
      relatedId: id,
      excludeUserId: user.id,
    });

    broadcastEvent({ type: 'data:refresh', module: 'meeting_requests' });
    res.status(201).json({ id });
  });

  router.patch('/meetings/:id/decision', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const id = String(req.params.id);
    const { decision, decisionNotes } = req.body as {
      decision?: 'accepted' | 'rejected' | 'clarification_requested';
      decisionNotes?: string;
    };

    if (!decision || !['accepted', 'rejected', 'clarification_requested'].includes(decision)) {
      res.status(400).json({ error: 'Invalid meeting decision.' });
      return;
    }

    const existing = db.prepare('SELECT * FROM meeting_requests WHERE id = ?').get(id) as
      | { id: string; requester_id: string; reason: string; status: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Meeting request not found.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE meeting_requests
      SET status = ?, decision_notes = ?, decided_by = ?, decided_at = ?
      WHERE id = ?
    `).run(decision, (decisionNotes || '').trim() || null, actor.id, now, id);

    writeAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      userRole: actor.role,
      action: 'MEETING_DECISION',
      module: 'meeting_requests',
      affectedRecord: id,
      previousValue: { status: existing.status },
      newValue: { status: decision, decisionNotes: (decisionNotes || '').trim() },
    });

    const titleMap = {
      accepted: 'Meeting Request Accepted',
      rejected: 'Meeting Request Declined',
      clarification_requested: 'Meeting Clarification Requested',
    };

    createNotification({
      userId: existing.requester_id,
      category: 'meeting',
      title: titleMap[decision],
      message: `${actor.fullName} updated your meeting "${existing.reason}": ${decisionNotes || decision}.`,
      relatedModule: 'meeting_requests',
      relatedId: id,
    });

    broadcastEvent({ type: 'data:refresh', module: 'meeting_requests' });
    res.json({ ok: true });
  });

  // ==================== TECH ADVISOR MAINTENANCE EXPENSES ====================

  router.get('/maintenance', requireAuth, requireAdmin, (_req, res) => {
    const rows = db
      .prepare(`
        SELECT m.*, sub.full_name as submitted_by_name, rev.full_name as reviewed_by_name
        FROM technical_maintenance_records m
        JOIN users sub ON sub.id = m.submitted_by
        LEFT JOIN users rev ON rev.id = m.reviewed_by
        ORDER BY m.created_at DESC
      `)
      .all() as Array<Record<string, unknown>>;

    res.json({
      records: rows.map((m) => ({
        id: m.id,
        submittedBy: m.submitted_by,
        submittedByName: m.submitted_by_name,
        category: m.category,
        itemDescription: m.item_description,
        estimatedCost: m.estimated_cost,
        actualCost: m.actual_cost,
        receiptAvailable: m.receipt_available === 1,
        receiptFileName: m.receipt_file_name,
        receiptDataUrl: m.receipt_data_url,
        noReceiptReason: m.no_receipt_reason,
        submissionDate: m.submission_date,
        status: m.status,
        reviewedBy: m.reviewed_by,
        reviewedByName: m.reviewed_by_name,
        reviewNotes: m.review_notes,
        reviewedAt: m.reviewed_at,
        createdAt: m.created_at,
      })),
    });
  });

  router.post('/maintenance', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const {
      category,
      itemDescription,
      estimatedCost,
      actualCost,
      receiptAvailable,
      receiptFileName,
      receiptDataUrl,
      noReceiptReason,
      submissionDate,
    } = req.body as {
      category?: string;
      itemDescription?: string;
      estimatedCost?: number;
      actualCost?: number | null;
      receiptAvailable?: boolean;
      receiptFileName?: string | null;
      receiptDataUrl?: string | null;
      noReceiptReason?: string | null;
      submissionDate?: string;
    };

    if (!category || !itemDescription || itemDescription.trim().length < 2) {
      res.status(400).json({ error: 'Category and item or service description are required.' });
      return;
    }
    const est = Number(estimatedCost);
    if (!Number.isFinite(est) || est < 0) {
      res.status(400).json({ error: 'Valid estimated cost in ETB is required.' });
      return;
    }
    const hasReceipt = Boolean(receiptAvailable && receiptDataUrl);
    if (!hasReceipt && (!noReceiptReason || noReceiptReason.trim().length < 3)) {
      res.status(400).json({
        error: 'Provide a supporting receipt or an explanation for why a receipt is unavailable.',
      });
      return;
    }

    const attError = validateAttachment(receiptFileName, null, receiptDataUrl);
    if (attError) {
      res.status(400).json({ error: attError });
      return;
    }

    const id = newId('mnt');
    const now = new Date().toISOString();
    const subDate = submissionDate || now.slice(0, 10);

    db.prepare(`
      INSERT INTO technical_maintenance_records (
        id, submitted_by, category, item_description, estimated_cost, actual_cost,
        receipt_available, receipt_file_name, receipt_data_url, no_receipt_reason,
        submission_date, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(
      id,
      actor.id,
      category.trim(),
      itemDescription.trim(),
      est,
      actualCost !== undefined && actualCost !== null ? Number(actualCost) : null,
      hasReceipt ? 1 : 0,
      receiptFileName ?? null,
      receiptDataUrl ?? null,
      hasReceipt ? null : (noReceiptReason || '').trim(),
      subDate,
      now
    );

    writeAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      userRole: actor.role,
      action: 'MAINTENANCE_EXPENSE_LOGGED',
      module: 'technical_maintenance',
      affectedRecord: id,
      newValue: {
        category,
        itemDescription: itemDescription.trim(),
        estimatedCost: est,
        receiptAvailable: hasReceipt,
      },
    });

    notifyAdmins({
      category: 'maintenance',
      title: 'Technical Maintenance Expense Logged',
      message: `${actor.fullName} logged ${itemDescription.trim()} (Est. ETB ${est.toFixed(2)}).`,
      relatedModule: 'technical_maintenance',
      relatedId: id,
      excludeUserId: actor.id,
    });

    broadcastEvent({ type: 'data:refresh', module: 'technical_maintenance' });
    res.status(201).json({ id });
  });

  router.patch('/maintenance/:id/review', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const id = String(req.params.id);
    const { status, actualCost, reviewNotes } = req.body as {
      status?: 'approved' | 'rejected' | 'completed';
      actualCost?: number | null;
      reviewNotes?: string;
    };

    if (!status || !['approved', 'rejected', 'completed'].includes(status)) {
      res.status(400).json({ error: 'Invalid maintenance status.' });
      return;
    }

    const existing = db.prepare('SELECT * FROM technical_maintenance_records WHERE id = ?').get(id) as
      | { id: string; status: string; actual_cost: number | null }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Maintenance record not found.' });
      return;
    }

    const now = new Date().toISOString();
    const finalActual =
      actualCost !== undefined && actualCost !== null && Number.isFinite(Number(actualCost))
        ? Number(actualCost)
        : existing.actual_cost;

    db.prepare(`
      UPDATE technical_maintenance_records
      SET status = ?, actual_cost = ?, reviewed_by = ?, review_notes = ?, reviewed_at = ?
      WHERE id = ?
    `).run(status, finalActual, actor.id, (reviewNotes || '').trim() || null, now, id);

    writeAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      userRole: actor.role,
      action: 'MAINTENANCE_EXPENSE_REVIEWED',
      module: 'technical_maintenance',
      affectedRecord: id,
      previousValue: { status: existing.status },
      newValue: { status, actualCost: finalActual, reviewNotes: (reviewNotes || '').trim() },
    });

    broadcastEvent({ type: 'data:refresh', module: 'technical_maintenance' });
    res.json({ ok: true });
  });

  // ==================== NOTIFICATIONS ====================

  router.get('/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const rows = db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 80')
      .all(user.id) as Array<Record<string, unknown>>;

    res.json({
      notifications: rows.map((n) => ({
        id: n.id,
        userId: n.user_id,
        category: n.category,
        title: n.title,
        message: n.message,
        relatedModule: n.related_module,
        relatedId: n.related_id,
        isRead: n.is_read === 1,
        createdAt: n.created_at,
      })),
    });
  });

  router.patch('/notifications/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
      String(req.params.id),
      user.id
    );
    res.json({ ok: true });
  });

  router.post('/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(user.id);
    res.json({ ok: true });
  });

  // ==================== AUDIT TRAIL & REPORTS ====================

  router.get('/my-activity', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const rows = db
      .prepare('SELECT * FROM audit_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 60')
      .all(user.id) as Array<Record<string, unknown>>;
    res.json({
      logs: rows.map(formatAuditRow),
    });
  });

  router.get('/audit-logs', requireAuth, requireAdmin, (req, res) => {
    const { userId, role, action, module, startDate, endDate, search } = req.query as Record<
      string,
      string | undefined
    >;

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (userId) {
      conditions.push('user_id = ?');
      params.push(userId);
    }
    if (role) {
      conditions.push('user_role = ?');
      params.push(role);
    }
    if (action) {
      conditions.push('action = ?');
      params.push(action);
    }
    if (module) {
      conditions.push('module = ?');
      params.push(module);
    }
    if (startDate) {
      conditions.push('created_at >= ?');
      params.push(`${startDate}T00:00:00.000Z`);
    }
    if (endDate) {
      conditions.push('created_at <= ?');
      params.push(`${endDate}T23:59:59.999Z`);
    }
    if (search) {
      conditions.push('(user_name LIKE ? OR action LIKE ? OR affected_record LIKE ? OR module LIKE ?)');
      const pat = `%${search}%`;
      params.push(pat, pat, pat, pat);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM audit_logs ${whereClause} ORDER BY created_at DESC LIMIT 300`)
      .all(...params) as Array<Record<string, unknown>>;

    res.json({ logs: rows.map(formatAuditRow) });
  });

  router.get('/audit-logs/export', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const rows = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC').all() as Array<
      Record<string, unknown>
    >;

    writeAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      userRole: actor.role,
      action: 'AUDIT_LOGS_EXPORTED',
      module: 'audit_trail',
      affectedRecord: 'audit_logs_csv',
      metadata: { exportedCount: rows.length },
    });

    const escapeCsv = (val: unknown): string => {
      const str = String(val ?? '');
      return `"${str.replace(/"/g, '""')}"`;
    };

    const header = [
      'ID',
      'Timestamp',
      'User ID',
      'User Name',
      'User Role',
      'Action',
      'Module',
      'Affected Record',
      'Previous Value',
      'New Value',
    ].join(',');

    const lines = rows.map((r) =>
      [
        escapeCsv(r.id),
        escapeCsv(r.created_at),
        escapeCsv(r.user_id),
        escapeCsv(r.user_name),
        escapeCsv(r.user_role),
        escapeCsv(r.action),
        escapeCsv(r.module),
        escapeCsv(r.affected_record),
        escapeCsv(r.previous_value_json),
        escapeCsv(r.new_value_json),
      ].join(',')
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="imc_audit_trail.csv"');
    res.send([header, ...lines].join('\n'));
  });

  router.get('/reports/analytics', requireAuth, requireAdmin, (req, res) => {
    const { startDate, endDate } = req.query as { startDate?: string; endDate?: string };
    const dateFilterSql =
      startDate && endDate ? 'WHERE submission_date >= ? AND submission_date <= ?' : '';
    const dateParams = startDate && endDate ? [startDate, endDate] : [];

    const employeeActivity = db
      .prepare(`
        SELECT u.id, u.full_name, u.role, u.department, u.job_title, u.is_active,
               (SELECT COUNT(*) FROM leave_requests l WHERE l.user_id = u.id) as leave_count,
               (SELECT COUNT(*) FROM expense_requests e WHERE e.requester_id = u.id) as expense_count,
               (SELECT COUNT(*) FROM summons s WHERE s.recipient_id = u.id) as summons_count,
               (SELECT COUNT(*) FROM messages m WHERE m.sender_id = u.id) as messages_sent
        FROM users u
        WHERE u.role != 'tech_advisor'
        ORDER BY u.full_name ASC
      `)
      .all();

    const expenseSummary = db
      .prepare(`
        SELECT status, COUNT(*) as count,
               COALESCE(SUM(requested_amount), 0) as requested_total,
               COALESCE(SUM(approved_amount), 0) as approved_total
        FROM expense_requests
        ${dateFilterSql}
        GROUP BY status
      `)
      .all(...dateParams);

    const categoryBreakdown = db
      .prepare(`
        SELECT category, COUNT(*) as count, COALESCE(SUM(requested_amount), 0) as total
        FROM expense_requests
        ${dateFilterSql}
        GROUP BY category
        ORDER BY total DESC
      `)
      .all(...dateParams);

    const paymentMetrics = db
      .prepare(`
        SELECT verification_status, COUNT(*) as count,
               COALESCE(SUM(authorized_amount), 0) as authorized_total,
               COALESCE(SUM(actual_amount_paid), 0) as paid_total
        FROM payment_records
        GROUP BY verification_status
      `)
      .all();

    const maintenanceSummary = db
      .prepare(`
        SELECT category, COUNT(*) as count,
               COALESCE(SUM(estimated_cost), 0) as estimated_total,
               COALESCE(SUM(COALESCE(actual_cost, estimated_cost)), 0) as actual_total
        FROM technical_maintenance_records
        GROUP BY category
      `)
      .all();

    const communicationStats = {
      totalConversations: (db.prepare('SELECT COUNT(*) as c FROM conversations').get() as { c: number }).c,
      totalMessages: (db.prepare('SELECT COUNT(*) as c FROM messages').get() as { c: number }).c,
      totalAuditEvents: (db.prepare('SELECT COUNT(*) as c FROM audit_logs').get() as { c: number }).c,
    };

    res.json({
      employeeActivity,
      expenseSummary,
      categoryBreakdown,
      paymentMetrics,
      maintenanceSummary,
      communicationStats,
    });
  });

  // ==================== SETTINGS & TECH ADVISOR SUPER ADMIN ====================

  router.get('/settings', requireAuth, (_req, res) => {
    const rows = db.prepare('SELECT key, value, updated_at FROM system_config').all() as Array<{
      key: string;
      value: string;
      updated_at: string;
    }>;
    const config: Record<string, string> = {};
    for (const r of rows) {
      if (r.key === 'bootstrap_completed') continue;
      config[r.key] = r.value;
    }
    res.json({ config });
  });

  router.patch('/settings', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const allowedKeys = new Set([
      'firm_name',
      'employee_to_employee_messaging',
      'require_receipt_threshold_etb',
      'fiscal_year',
      ...(actor.role === 'tech_advisor' ? ['maintenance_mode'] : []),
    ]);

    const updates = req.body as Record<string, unknown>;
    const now = new Date().toISOString();
    const changed: Record<string, unknown> = {};

    db.transaction(() => {
      for (const [key, val] of Object.entries(updates)) {
        if (!allowedKeys.has(key)) continue;
        const strVal = String(val);
        db.prepare(`
          INSERT INTO system_config (key, value, updated_by, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
        `).run(key, strVal, actor.id, now);
        changed[key] = strVal;
      }

      if (Object.keys(changed).length > 0) {
        writeAuditLog({
          userId: actor.id,
          userName: actor.fullName,
          userRole: actor.role,
          action: 'SETTINGS_UPDATED',
          module: 'settings',
          affectedRecord: 'system_config',
          newValue: changed,
        });
      }
    })();

    broadcastEvent({ type: 'data:refresh', module: 'settings' });
    res.json({ ok: true });
  });

  router.get('/admin/database-stats', requireAuth, requireTechAdvisor, (_req, res) => {
    const tables = [
      'users',
      'roles',
      'conversations',
      'messages',
      'leave_requests',
      'expense_requests',
      'payment_records',
      'summons',
      'meeting_requests',
      'technical_maintenance_records',
      'notifications',
      'audit_logs',
      'system_config',
      'system_backups',
    ];

    const tableCounts = tables.map((table) => {
      const row = db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as { c: number };
      return { table, count: row.c };
    });

    const dbFilePath = path.join(process.cwd(), 'data', 'imc.db');
    const fileSizeBytes = fs.existsSync(dbFilePath) ? fs.statSync(dbFilePath).size : 0;
    const integrity = db.pragma('integrity_check', { simple: true });
    const journalMode = db.pragma('journal_mode', { simple: true });

    res.json({
      tableCounts,
      fileSizeBytes,
      integrity,
      journalMode,
      onlineUsers: getOnlineUserIds().length,
    });
  });

  router.get('/admin/table-preview/:table', requireAuth, requireTechAdvisor, (req, res) => {
    const table = String(req.params.table);
    const allowedTables: Record<string, string> = {
      users: 'SELECT id, username, email, full_name, role, department, job_title, is_active, is_hidden_from_directory, last_login_at FROM users LIMIT 50',
      leave_requests: 'SELECT * FROM leave_requests ORDER BY created_at DESC LIMIT 50',
      expense_requests: 'SELECT * FROM expense_requests ORDER BY created_at DESC LIMIT 50',
      payment_records: 'SELECT id, expense_id, paid_by, authorized_amount, actual_amount_paid, payment_date, payment_method, payment_reference, verification_status, discrepancy_flags_json FROM payment_records ORDER BY created_at DESC LIMIT 50',
      summons: 'SELECT * FROM summons ORDER BY created_at DESC LIMIT 50',
      meeting_requests: 'SELECT * FROM meeting_requests ORDER BY created_at DESC LIMIT 50',
      technical_maintenance_records: 'SELECT id, submitted_by, category, item_description, estimated_cost, actual_cost, receipt_available, status, submission_date FROM technical_maintenance_records ORDER BY created_at DESC LIMIT 50',
      audit_logs: 'SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 50',
      system_config: 'SELECT * FROM system_config',
    };

    const sql = allowedTables[table];
    if (!sql) {
      res.status(400).json({ error: 'Invalid or restricted table preview.' });
      return;
    }
    const rows = db.prepare(sql).all();
    res.json({ rows });
  });

  router.get('/admin/integrations', requireAuth, requireTechAdvisor, (_req, res) => {
    res.json({
      integrations: [
        {
          id: 'firestore_cloud',
          name: 'Cloud Firestore Cross-Device Sync',
          status: 'Active',
          details: 'Provisioned Enterprise Firestore database (ai-studio-tibebemengistuim) with Google Sign-In & live onSnapshot sync',
        },
        {
          id: 'ws_realtime',
          name: 'WebSocket Real-Time Engine',
          status: 'Active',
          details: `Connected active client sockets: ${getOnlineUserIds().length}`,
        },
        {
          id: 'sqlite_wal',
          name: 'SQLite WAL Storage & Audit Triggers',
          status: 'Active',
          details: 'Immutable append-only triggers enforced on audit_logs',
        },
        {
          id: 'gemini_capability',
          name: 'Server-Side Gemini API Secret',
          status: process.env.GEMINI_API_KEY ? 'Configured' : 'Not Configured',
          details: process.env.GEMINI_API_KEY
            ? 'GEMINI_API_KEY detected in server environment'
            : 'Optional — configure in Secrets panel if AI features are enabled later',
        },
        {
          id: 'env_passcodes',
          name: 'Environment Admin Passcode Override',
          status:
            process.env.PRINCIPAL_ACCESS_PASSCODE || process.env.TECH_ADVISOR_ACCESS_PASSCODE
              ? 'Active'
              : 'Managed via Setup Claim',
          details: 'Server-side scrypt/timingSafeEqual verification active',
        },
      ],
    });
  });

  router.get('/admin/backups', requireAuth, requireTechAdvisor, (_req, res) => {
    const rows = db
      .prepare(`
        SELECT b.id, b.backup_name, b.record_counts_json, b.created_at, u.full_name as created_by_name
        FROM system_backups b
        JOIN users u ON u.id = b.created_by
        ORDER BY b.created_at DESC
      `)
      .all() as Array<Record<string, unknown>>;

    res.json({
      backups: rows.map((b) => ({
        id: b.id,
        backupName: b.backup_name,
        recordCounts: JSON.parse(b.record_counts_json as string),
        createdByName: b.created_by_name,
        createdAt: b.created_at,
      })),
    });
  });

  router.post('/admin/backups', requireAuth, requireTechAdvisor, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const now = new Date().toISOString();
    const backupName =
      typeof req.body?.backupName === 'string' && req.body.backupName.trim()
        ? req.body.backupName.trim()
        : `IMC_Snapshot_${now.slice(0, 19).replace(/[:T]/g, '-')}`;

    const snapshot = {
      exportedAt: now,
      users: db
        .prepare(
          'SELECT id, username, email, full_name, role, department, job_title, phone, is_active, is_hidden_from_directory, created_at FROM users'
        )
        .all(),
      leave_requests: db.prepare('SELECT * FROM leave_requests').all(),
      expense_requests: db.prepare('SELECT * FROM expense_requests').all(),
      payment_records: db
        .prepare(
          'SELECT id, expense_id, paid_by, authorized_amount, actual_amount_paid, payment_date, payment_method, payment_reference, verification_status, discrepancy_flags_json, created_at FROM payment_records'
        )
        .all(),
      summons: db.prepare('SELECT * FROM summons').all(),
      meeting_requests: db.prepare('SELECT * FROM meeting_requests').all(),
      technical_maintenance_records: db
        .prepare(
          'SELECT id, submitted_by, category, item_description, estimated_cost, actual_cost, receipt_available, no_receipt_reason, submission_date, status, created_at FROM technical_maintenance_records'
        )
        .all(),
      audit_logs: db.prepare('SELECT * FROM audit_logs').all(),
      system_config: db.prepare('SELECT * FROM system_config').all(),
    };

    const recordCounts = Object.fromEntries(
      Object.entries(snapshot)
        .filter(([, v]) => Array.isArray(v))
        .map(([k, v]) => [k, (v as unknown[]).length])
    );

    const id = newId('bak');
    db.prepare(`
      INSERT INTO system_backups (id, created_by, backup_name, record_counts_json, snapshot_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, actor.id, backupName, JSON.stringify(recordCounts), JSON.stringify(snapshot), now);

    writeAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      userRole: actor.role,
      action: 'BACKUP_CREATED',
      module: 'backups',
      affectedRecord: id,
      newValue: { backupName, recordCounts },
    });

    res.status(201).json({ id, backupName, recordCounts, createdAt: now });
  });

  router.get('/admin/backups/:id/download', requireAuth, requireTechAdvisor, (req, res) => {
    const row = db
      .prepare('SELECT backup_name, snapshot_json FROM system_backups WHERE id = ?')
      .get(String(req.params.id)) as { backup_name: string; snapshot_json: string } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Backup not found.' });
      return;
    }

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${row.backup_name}.json"`);
    res.send(row.snapshot_json);
  });

  // ==================== FIREBASE CLOUD SYNC EXPORT / IMPORT ====================

  router.get('/sync/export', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const admin = isAdminRole(actor.role);
    const treasuryOrAdmin = admin || actor.role === 'receptionist';

    const cfgRows = db.prepare('SELECT key, value FROM system_config').all() as Array<{
      key: string;
      value: string;
    }>;
    const config: Record<string, string> = {};
    for (const r of cfgRows) {
      if (r.key === 'bootstrap_completed') continue;
      config[r.key] = r.value;
    }

    const allUserRows = db.prepare('SELECT * FROM users ORDER BY full_name ASC').all() as DbUserRow[];
    const publicUsers: UserRecord[] = allUserRows.map(toPublicUser);
    const users = admin ? publicUsers : filterVisibleDirectoryUsers(publicUsers, actor.role);

    const leaveRows = (admin
      ? db
          .prepare(`
            SELECT l.*, u.full_name as employee_name, u.job_title as employee_title, u.department,
                   rev.full_name as reviewed_by_name
            FROM leave_requests l
            JOIN users u ON u.id = l.user_id
            LEFT JOIN users rev ON rev.id = l.reviewed_by
            ORDER BY l.created_at DESC
            LIMIT 50
          `)
          .all()
      : db
          .prepare(`
            SELECT l.*, u.full_name as employee_name, u.job_title as employee_title, u.department,
                   rev.full_name as reviewed_by_name
            FROM leave_requests l
            JOIN users u ON u.id = l.user_id
            LEFT JOIN users rev ON rev.id = l.reviewed_by
            WHERE l.user_id = ?
            ORDER BY l.created_at DESC
            LIMIT 50
          `)
          .all(actor.id)) as Array<Record<string, unknown>>;

    const leaves: LeaveRequestRecord[] = leaveRows.map((r) => ({
      id: r.id as string,
      userId: r.user_id as string,
      employeeName: r.employee_name as string,
      employeeTitle: r.employee_title as string,
      department: r.department as string,
      startDate: r.start_date as string,
      returnDate: r.return_date as string,
      reason: r.reason as string,
      notes: r.notes as string,
      status: r.status as LeaveRequestRecord['status'],
      reviewedBy: r.reviewed_by as string | null,
      reviewedByName: r.reviewed_by_name as string | null,
      reviewNotes: r.review_notes as string | null,
      reviewedAt: r.reviewed_at as string | null,
      createdAt: r.created_at as string,
    }));

    const expRows = (treasuryOrAdmin
      ? db
          .prepare(`
            SELECT e.*, req.full_name as requester_name, req.role as requester_role,
                   app.full_name as approved_by_name
            FROM expense_requests e
            JOIN users req ON req.id = e.requester_id
            LEFT JOIN users app ON app.id = e.approved_by
            ORDER BY e.created_at DESC
            LIMIT 50
          `)
          .all()
      : db
          .prepare(`
            SELECT e.*, req.full_name as requester_name, req.role as requester_role,
                   app.full_name as approved_by_name
            FROM expense_requests e
            JOIN users req ON req.id = e.requester_id
            LEFT JOIN users app ON app.id = e.approved_by
            WHERE e.requester_id = ?
            ORDER BY e.created_at DESC
            LIMIT 50
          `)
          .all(actor.id)) as Array<Record<string, unknown>>;

    const expenses: ExpenseRequestRecord[] = expRows.map((r) => ({
      id: r.id as string,
      requesterId: r.requester_id as string,
      requesterName: r.requester_name as string,
      requesterRole: r.requester_role as UserRole,
      description: r.description as string,
      category: r.category as string,
      requestedAmount: r.requested_amount as number,
      approvedAmount: r.approved_amount as number | null,
      submissionDate: r.submission_date as string,
      notes: r.notes as string,
      status: r.status as ExpenseRequestRecord['status'],
      approvedBy: r.approved_by as string | null,
      approvedByName: r.approved_by_name as string | null,
      approvedAt: r.approved_at as string | null,
      rejectionReason: r.rejection_reason as string | null,
      attachments: [],
      payment: null,
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string,
    }));

    const payRows = treasuryOrAdmin
      ? (db
          .prepare(`
            SELECT p.*, u1.full_name as paid_by_name, u2.full_name as verified_by_name
            FROM payment_records p
            JOIN users u1 ON u1.id = p.paid_by
            LEFT JOIN users u2 ON u2.id = p.verified_by
            ORDER BY p.created_at DESC
            LIMIT 50
          `)
          .all() as Array<Record<string, unknown>>)
      : [];

    const payments: PaymentRecord[] = payRows.map((p) => ({
      id: p.id as string,
      expenseId: p.expense_id as string,
      paidBy: p.paid_by as string,
      paidByName: p.paid_by_name as string,
      authorizedAmount: p.authorized_amount as number,
      actualAmountPaid: p.actual_amount_paid as number,
      paymentDate: p.payment_date as string,
      paymentMethod: p.payment_method as string,
      paymentReference: p.payment_reference as string,
      receiptFileName: p.receipt_file_name as string | null,
      receiptDataUrl: null,
      notes: p.notes as string,
      verificationStatus: p.verification_status as PaymentRecord['verificationStatus'],
      discrepancyFlags: JSON.parse((p.discrepancy_flags_json as string) || '[]'),
      verifiedBy: p.verified_by as string | null,
      verifiedByName: p.verified_by_name as string | null,
      verifiedAt: p.verified_at as string | null,
      verificationNotes: p.verification_notes as string | null,
      createdAt: p.created_at as string,
    }));

    const sumRows = (admin
      ? db
          .prepare(`
            SELECT s.*, iss.full_name as issued_by_name, rec.full_name as recipient_name, rec.role as recipient_role,
                   sr.id as resp_id, sr.response_type, sr.response_note, sr.responded_at
            FROM summons s
            JOIN users iss ON iss.id = s.issued_by
            JOIN users rec ON rec.id = s.recipient_id
            LEFT JOIN summons_responses sr ON sr.summons_id = s.id
            ORDER BY s.created_at DESC
            LIMIT 50
          `)
          .all()
      : db
          .prepare(`
            SELECT s.*, iss.full_name as issued_by_name, rec.full_name as recipient_name, rec.role as recipient_role,
                   sr.id as resp_id, sr.response_type, sr.response_note, sr.responded_at
            FROM summons s
            JOIN users iss ON iss.id = s.issued_by
            JOIN users rec ON rec.id = s.recipient_id
            LEFT JOIN summons_responses sr ON sr.summons_id = s.id
            WHERE s.recipient_id = ?
            ORDER BY s.created_at DESC
            LIMIT 50
          `)
          .all(actor.id)) as Array<Record<string, unknown>>;

    const summons: SummonsRecord[] = sumRows.map((s) => ({
      id: s.id as string,
      issuedBy: s.issued_by as string,
      issuedByName: s.issued_by_name as string,
      recipientId: s.recipient_id as string,
      recipientName: s.recipient_name as string,
      recipientRole: s.recipient_role as UserRole,
      batchId: s.batch_id as string | null,
      reason: s.reason as string,
      message: s.message as string,
      deadlineAt: s.deadline_at as string | null,
      status: s.status as SummonsRecord['status'],
      createdAt: s.created_at as string,
      response: s.resp_id
        ? {
            id: s.resp_id as string,
            responseType: s.response_type as SummonsResponseType,
            responseNote: s.response_note as string | null,
            respondedAt: s.responded_at as string,
          }
        : null,
    }));

    const mtgRows = (admin
      ? db
          .prepare(`
            SELECT m.*, u.full_name as requester_name, u.role as requester_role, d.full_name as decided_by_name
            FROM meeting_requests m
            JOIN users u ON u.id = m.requester_id
            LEFT JOIN users d ON d.id = m.decided_by
            ORDER BY m.created_at DESC
            LIMIT 50
          `)
          .all()
      : db
          .prepare(`
            SELECT m.*, u.full_name as requester_name, u.role as requester_role, d.full_name as decided_by_name
            FROM meeting_requests m
            JOIN users u ON u.id = m.requester_id
            LEFT JOIN users d ON d.id = m.decided_by
            WHERE m.requester_id = ?
            ORDER BY m.created_at DESC
            LIMIT 50
          `)
          .all(actor.id)) as Array<Record<string, unknown>>;

    const meetings: MeetingRequestRecord[] = mtgRows.map((m) => ({
      id: m.id as string,
      requesterId: m.requester_id as string,
      requesterName: m.requester_name as string,
      requesterRole: m.requester_role as UserRole,
      reason: m.reason as string,
      explanation: m.explanation as string,
      requestedDate: m.requested_date as string,
      status: m.status as MeetingRequestRecord['status'],
      decisionNotes: m.decision_notes as string | null,
      decidedBy: m.decided_by as string | null,
      decidedByName: m.decided_by_name as string | null,
      decidedAt: m.decided_at as string | null,
      createdAt: m.created_at as string,
    }));

    const maintRows = admin
      ? (db
          .prepare(`
            SELECT m.*, sub.full_name as submitted_by_name, rev.full_name as reviewed_by_name
            FROM technical_maintenance_records m
            JOIN users sub ON sub.id = m.submitted_by
            LEFT JOIN users rev ON rev.id = m.reviewed_by
            ORDER BY m.created_at DESC
            LIMIT 50
          `)
          .all() as Array<Record<string, unknown>>)
      : [];

    const maintenance: MaintenanceExpenseRecord[] = maintRows.map((m) => ({
      id: m.id as string,
      submittedBy: m.submitted_by as string,
      submittedByName: m.submitted_by_name as string,
      category: m.category as string,
      itemDescription: m.item_description as string,
      estimatedCost: m.estimated_cost as number,
      actualCost: m.actual_cost as number | null,
      receiptAvailable: m.receipt_available === 1,
      receiptFileName: m.receipt_file_name as string | null,
      receiptDataUrl: null,
      noReceiptReason: m.no_receipt_reason as string | null,
      submissionDate: m.submission_date as string,
      status: m.status as MaintenanceExpenseRecord['status'],
      reviewedBy: m.reviewed_by as string | null,
      reviewedByName: m.reviewed_by_name as string | null,
      reviewNotes: m.review_notes as string | null,
      reviewedAt: m.reviewed_at as string | null,
      createdAt: m.created_at as string,
    }));

    const auditLogs: AuditLogRecord[] = admin
      ? ((db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 20').all() as Array<
          Record<string, unknown>
        >).map(formatAuditRow) as AuditLogRecord[])
      : [];

    const bundle: LocalSyncExportBundle = {
      config,
      users,
      leaves,
      expenses,
      payments,
      summons,
      meetings,
      maintenance,
      auditLogs,
    };

    res.json(bundle);
  });

  router.post('/sync/import', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.authUser!;
    const admin = isAdminRole(actor.role);
    const treasuryOrAdmin = admin || actor.role === 'receptionist';
    const bundle = req.body as Partial<RemoteSyncBundle> | undefined;

    if (!bundle || typeof bundle !== 'object') {
      res.status(400).json({ error: 'Invalid cloud sync payload.' });
      return;
    }

    const userExists = (id?: string | null): boolean => {
      if (!id) return false;
      return Boolean(db.prepare('SELECT 1 FROM users WHERE id = ?').get(id));
    };

    const expenseExists = (id?: string | null): boolean => {
      if (!id) return false;
      return Boolean(db.prepare('SELECT 1 FROM expense_requests WHERE id = ?').get(id));
    };

    let appliedCount = 0;
    const now = new Date().toISOString();

    db.transaction(() => {
      // 1. Workspace Config (admins only)
      if (admin && bundle.workspaceConfig) {
        const cfg = bundle.workspaceConfig;
        const pairs: Array<[string, string]> = [
          ['firm_name', cfg.firmName || 'Tibebe Mengistu Authorized Auditors'],
          ['currency_code', cfg.currencyCode || 'ETB'],
          ['fiscal_year', cfg.fiscalYear || '2026'],
          ['employee_to_employee_messaging', cfg.employeeToEmployeeMessaging ? 'true' : 'false'],
          ['require_receipt_threshold_etb', String(cfg.requireReceiptThresholdEtb ?? 500)],
        ];
        if (actor.role === 'tech_advisor') {
          pairs.push(['maintenance_mode', cfg.maintenanceMode ? 'true' : 'false']);
        }
        for (const [k, v] of pairs) {
          const cur = db.prepare('SELECT value FROM system_config WHERE key = ?').get(k) as
            | { value: string }
            | undefined;
          if (!cur || cur.value !== v) {
            db.prepare(`
              INSERT INTO system_config (key, value, updated_by, updated_at)
              VALUES (?, ?, ?, ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
            `).run(k, v, actor.id, now);
            appliedCount += 1;
          }
        }
      }

      // 2. Staff Profiles (admins only, never overwrite Tech Advisor, credentials, or locally removed accounts)
      if (admin && Array.isArray(bundle.staffProfiles)) {
        let deletedIds = new Set<string>();
        try {
          const rawDeleted = getConfigValue('deleted_user_ids', '[]');
          const parsedDeleted = JSON.parse(rawDeleted);
          if (Array.isArray(parsedDeleted)) {
            deletedIds = new Set(parsedDeleted.filter((x): x is string => typeof x === 'string'));
          }
        } catch {
          deletedIds = new Set<string>();
        }
        for (const sp of bundle.staffProfiles) {
          if (!sp?.id || !sp?.username || sp.role === 'tech_advisor' || deletedIds.has(sp.id)) continue;
          const existing = db
            .prepare('SELECT id, role, full_name, department, job_title, is_active, updated_at FROM users WHERE id = ? OR username = ? COLLATE NOCASE')
            .get(sp.id, sp.username) as
            | {
                id: string;
                role: string;
                full_name: string;
                department: string;
                job_title: string;
                is_active: number;
                updated_at: string;
              }
            | undefined;

          if (!existing) {
            const safeEmail = `${sp.username.toLowerCase().replace(/[^a-z0-9._-]/g, '_')}@tmauditors.et`;
            const emailConflict = db.prepare('SELECT 1 FROM users WHERE email = ? COLLATE NOCASE').get(safeEmail);
            if (!emailConflict) {
              db.prepare(`
                INSERT INTO users (
                  id, username, email, full_name, role, department, job_title, phone,
                  is_active, is_hidden_from_directory, must_change_password, custom_permissions_json,
                  created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, 1, '[]', ?, ?)
              `).run(
                sp.id,
                sp.username,
                safeEmail,
                sp.fullName,
                sp.role === 'principal' || sp.role === 'receptionist' ? sp.role : 'employee',
                sp.department,
                sp.jobTitle,
                sp.isActive ? 1 : 0,
                sp.isHiddenFromDirectory ? 1 : 0,
                sp.updatedAt || now,
                sp.updatedAt || now
              );
              appliedCount += 1;
            }
          } else if (existing.role !== 'tech_advisor' && existing.updated_at < sp.updatedAt) {
            const nextActive = sp.isActive ? 1 : 0;
            if (
              existing.full_name !== sp.fullName ||
              existing.department !== sp.department ||
              existing.job_title !== sp.jobTitle ||
              existing.is_active !== nextActive
            ) {
              db.prepare(`
                UPDATE users
                SET full_name = ?, department = ?, job_title = ?, is_active = ?, updated_at = ?
                WHERE id = ?
              `).run(sp.fullName, sp.department, sp.jobTitle, nextActive, sp.updatedAt || now, existing.id);
              appliedCount += 1;
            }
          }
        }
      }

      // 3. Leave Requests
      if (Array.isArray(bundle.leaves)) {
        for (const l of bundle.leaves) {
          if (!l?.id || !userExists(l.userId)) continue;
          if (!admin && l.userId !== actor.id) continue;
          const reviewer = userExists(l.reviewedBy) ? l.reviewedBy : null;
          const existing = db
            .prepare('SELECT status, notes, review_notes FROM leave_requests WHERE id = ?')
            .get(l.id) as { status: string; notes: string; review_notes: string | null } | undefined;

          if (!existing) {
            db.prepare(`
              INSERT INTO leave_requests (
                id, user_id, start_date, return_date, reason, notes, status,
                reviewed_by, review_notes, reviewed_at, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              l.id,
              l.userId,
              l.startDate,
              l.returnDate,
              l.reason,
              l.notes || '',
              l.status,
              reviewer,
              l.reviewNotes ?? null,
              l.status === 'pending' ? null : l.updatedAt || now,
              l.createdAt || now
            );
            appliedCount += 1;
          } else if (
            existing.status !== l.status ||
            existing.notes !== (l.notes || '') ||
            (existing.review_notes ?? null) !== (l.reviewNotes ?? null)
          ) {
            db.prepare(`
              UPDATE leave_requests
              SET notes = ?, status = ?, reviewed_by = ?, review_notes = ?, reviewed_at = ?
              WHERE id = ?
            `).run(
              l.notes || '',
              l.status,
              reviewer,
              l.reviewNotes ?? null,
              l.status === 'pending' ? null : l.updatedAt || now,
              l.id
            );
            appliedCount += 1;
          }
        }
      }

      // 4. Expense Requests
      if (Array.isArray(bundle.expenses)) {
        for (const e of bundle.expenses) {
          if (!e?.id || !userExists(e.requesterId)) continue;
          if (!treasuryOrAdmin && e.requesterId !== actor.id) continue;
          const approver = userExists(e.approvedBy) ? e.approvedBy : null;
          const existing = db
            .prepare('SELECT status, approved_amount, updated_at, notes FROM expense_requests WHERE id = ?')
            .get(e.id) as
            | { status: string; approved_amount: number | null; updated_at: string; notes: string }
            | undefined;

          if (!existing) {
            db.prepare(`
              INSERT INTO expense_requests (
                id, requester_id, description, category, requested_amount, approved_amount,
                submission_date, notes, status, approved_by, approved_at, rejection_reason,
                created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              e.id,
              e.requesterId,
              e.description,
              e.category,
              e.requestedAmount,
              e.approvedAmount ?? null,
              e.submissionDate,
              e.notes || '',
              e.status,
              approver,
              approver ? e.updatedAt || now : null,
              e.rejectionReason ?? null,
              e.createdAt || now,
              e.updatedAt || now
            );
            appliedCount += 1;
          } else if (
            existing.status !== e.status ||
            existing.approved_amount !== (e.approvedAmount ?? null) ||
            existing.notes !== (e.notes || '')
          ) {
            db.prepare(`
              UPDATE expense_requests
              SET approved_amount = ?, notes = ?, status = ?, approved_by = ?, rejection_reason = ?, updated_at = ?
              WHERE id = ?
            `).run(
              e.approvedAmount ?? null,
              e.notes || '',
              e.status,
              approver,
              e.rejectionReason ?? null,
              e.updatedAt || now,
              e.id
            );
            appliedCount += 1;
          }
        }
      }

      // 5. Payment Records (preserve existing receipt_data_url blobs locally)
      if (treasuryOrAdmin && Array.isArray(bundle.payments)) {
        for (const p of bundle.payments) {
          if (!p?.id || !expenseExists(p.expenseId) || !userExists(p.paidBy)) continue;
          const verifier = userExists(p.verifiedBy) ? p.verifiedBy : null;
          const flagsJson = JSON.stringify(p.discrepancyFlags || []);
          const existing = db
            .prepare('SELECT verification_status, verification_notes, notes FROM payment_records WHERE id = ?')
            .get(p.id) as
            | { verification_status: string; verification_notes: string | null; notes: string }
            | undefined;

          if (!existing) {
            const conflictExp = db
              .prepare('SELECT id FROM payment_records WHERE expense_id = ?')
              .get(p.expenseId);
            if (!conflictExp) {
              db.prepare(`
                INSERT INTO payment_records (
                  id, expense_id, paid_by, authorized_amount, actual_amount_paid,
                  payment_date, payment_method, payment_reference, receipt_file_name,
                  notes, verification_status, discrepancy_flags_json, verified_by,
                  verified_at, verification_notes, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              `).run(
                p.id,
                p.expenseId,
                p.paidBy,
                p.authorizedAmount,
                p.actualAmountPaid,
                p.paymentDate,
                p.paymentMethod,
                p.paymentReference || '',
                p.receiptFileName ?? null,
                p.notes || '',
                p.verificationStatus,
                flagsJson,
                verifier,
                verifier ? p.updatedAt || now : null,
                p.verificationNotes ?? null,
                p.createdAt || now
              );
              appliedCount += 1;
            }
          } else if (
            existing.verification_status !== p.verificationStatus ||
            (existing.verification_notes ?? null) !== (p.verificationNotes ?? null) ||
            existing.notes !== (p.notes || '')
          ) {
            db.prepare(`
              UPDATE payment_records
              SET notes = ?, verification_status = ?, discrepancy_flags_json = ?,
                  verified_by = ?, verification_notes = ?, verified_at = ?
              WHERE id = ?
            `).run(
              p.notes || '',
              p.verificationStatus,
              flagsJson,
              verifier,
              p.verificationNotes ?? null,
              verifier ? p.updatedAt || now : null,
              p.id
            );
            appliedCount += 1;
          }
        }
      }

      // 6. Summons & Responses
      if (Array.isArray(bundle.summons)) {
        for (const s of bundle.summons) {
          if (!s?.id || !userExists(s.issuedBy) || !userExists(s.recipientId)) continue;
          if (!admin && s.recipientId !== actor.id) continue;
          const existing = db.prepare('SELECT status FROM summons WHERE id = ?').get(s.id) as
            | { status: string }
            | undefined;

          if (!existing) {
            db.prepare(`
              INSERT INTO summons (id, issued_by, recipient_id, reason, message, status, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(s.id, s.issuedBy, s.recipientId, s.reason, s.message, s.status, s.createdAt || now);
            appliedCount += 1;
          } else if (existing.status !== s.status) {
            db.prepare('UPDATE summons SET status = ? WHERE id = ?').run(s.status, s.id);
            appliedCount += 1;
          }

          if (s.responseType && s.responseType !== 'none') {
            const existingResp = db
              .prepare('SELECT response_type, response_note FROM summons_responses WHERE summons_id = ?')
              .get(s.id) as { response_type: string; response_note: string | null } | undefined;
            if (!existingResp) {
              db.prepare(`
                INSERT INTO summons_responses (id, summons_id, respondent_id, response_type, response_note, responded_at)
                VALUES (?, ?, ?, ?, ?, ?)
              `).run(
                newId('sres'),
                s.id,
                s.recipientId,
                s.responseType,
                s.responseNote ?? null,
                s.updatedAt || now
              );
              appliedCount += 1;
            } else if (
              existingResp.response_type !== s.responseType ||
              (existingResp.response_note ?? null) !== (s.responseNote ?? null)
            ) {
              db.prepare(`
                UPDATE summons_responses SET response_type = ?, response_note = ? WHERE summons_id = ?
              `).run(s.responseType, s.responseNote ?? null, s.id);
              appliedCount += 1;
            }
          }
        }
      }

      // 7. Meeting Requests
      if (Array.isArray(bundle.meetings)) {
        for (const m of bundle.meetings) {
          if (!m?.id || !userExists(m.requesterId)) continue;
          if (!admin && m.requesterId !== actor.id) continue;
          const decider = userExists(m.decidedBy) ? m.decidedBy : null;
          const existing = db
            .prepare('SELECT status, decision_notes FROM meeting_requests WHERE id = ?')
            .get(m.id) as { status: string; decision_notes: string | null } | undefined;

          if (!existing) {
            db.prepare(`
              INSERT INTO meeting_requests (
                id, requester_id, reason, explanation, requested_date, status,
                decision_notes, decided_by, decided_at, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              m.id,
              m.requesterId,
              m.reason,
              m.explanation || '',
              m.requestedDate,
              m.status,
              m.decisionNotes ?? null,
              decider,
              decider ? m.updatedAt || now : null,
              m.createdAt || now
            );
            appliedCount += 1;
          } else if (
            existing.status !== m.status ||
            (existing.decision_notes ?? null) !== (m.decisionNotes ?? null)
          ) {
            db.prepare(`
              UPDATE meeting_requests
              SET status = ?, decision_notes = ?, decided_by = ?, decided_at = ?
              WHERE id = ?
            `).run(
              m.status,
              m.decisionNotes ?? null,
              decider,
              decider ? m.updatedAt || now : null,
              m.id
            );
            appliedCount += 1;
          }
        }
      }

      // 8. Technical Maintenance Records (admins only)
      if (admin && Array.isArray(bundle.maintenance)) {
        for (const mnt of bundle.maintenance) {
          if (!mnt?.id || !userExists(mnt.submittedBy)) continue;
          const reviewer = userExists(mnt.reviewedBy) ? mnt.reviewedBy : null;
          const existing = db
            .prepare('SELECT status, actual_cost, review_notes FROM technical_maintenance_records WHERE id = ?')
            .get(mnt.id) as
            | { status: string; actual_cost: number | null; review_notes: string | null }
            | undefined;

          if (!existing) {
            db.prepare(`
              INSERT INTO technical_maintenance_records (
                id, submitted_by, category, item_description, estimated_cost, actual_cost,
                receipt_available, receipt_file_name, no_receipt_reason, submission_date,
                status, reviewed_by, review_notes, reviewed_at, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              mnt.id,
              mnt.submittedBy,
              mnt.category,
              mnt.itemDescription,
              mnt.estimatedCost,
              mnt.actualCost ?? null,
              mnt.receiptAvailable ? 1 : 0,
              mnt.receiptFileName ?? null,
              mnt.noReceiptReason ?? null,
              mnt.submissionDate,
              mnt.status,
              reviewer,
              mnt.reviewNotes ?? null,
              reviewer ? mnt.updatedAt || now : null,
              mnt.createdAt || now
            );
            appliedCount += 1;
          } else if (
            existing.status !== mnt.status ||
            existing.actual_cost !== (mnt.actualCost ?? null) ||
            (existing.review_notes ?? null) !== (mnt.reviewNotes ?? null)
          ) {
            db.prepare(`
              UPDATE technical_maintenance_records
              SET status = ?, actual_cost = ?, reviewed_by = ?, review_notes = ?, reviewed_at = ?
              WHERE id = ?
            `).run(
              mnt.status,
              mnt.actualCost ?? null,
              reviewer,
              mnt.reviewNotes ?? null,
              reviewer ? mnt.updatedAt || now : null,
              mnt.id
            );
            appliedCount += 1;
          }
        }
      }
    })();

    if (appliedCount > 0) {
      broadcastEvent({ type: 'data:refresh', module: 'cloud_sync' });
    }

    res.json({ appliedCount });
  });

  return router;
}

function formatAuditRow(r: Record<string, unknown>) {
  return {
    id: r.id,
    userId: r.user_id,
    userName: r.user_name,
    userRole: r.user_role,
    action: r.action,
    module: r.module,
    affectedRecord: r.affected_record,
    previousValue: r.previous_value_json ? JSON.parse(r.previous_value_json as string) : null,
    newValue: r.new_value_json ? JSON.parse(r.new_value_json as string) : null,
    metadata: r.metadata_json ? JSON.parse(r.metadata_json as string) : null,
    createdAt: r.created_at,
  };
}
