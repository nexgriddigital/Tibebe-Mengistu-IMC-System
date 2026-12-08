import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db, writeAuditLog } from './db.ts';
import { isAdminRole } from '../src/shared/rules.ts';
import type { UserRecord, UserRole } from '../src/shared/types.ts';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  return process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : EPHEMERAL_SECRET;
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt ?? crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, storedHash: string, storedSalt: string): boolean {
  if (!storedHash || !storedSalt) return false;
  try {
    const derived = crypto.scryptSync(password, storedSalt, 64);
    const expected = Buffer.from(storedHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export interface TokenPayload {
  sub: string;
  role: UserRole;
  iat: number;
  exp: number;
}

export function signToken(userId: string, role: UserRole): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: TokenPayload = {
    sub: userId,
    role,
    iat: now,
    exp: now + 60 * 60 * 12, // 12 hour session
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken(token: string): TokenPayload | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  const bufProvided = Buffer.from(providedSig);
  const bufExpected = Buffer.from(expectedSig);
  if (bufProvided.length !== bufExpected.length || !crypto.timingSafeEqual(bufProvided, bufExpected)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.sub || !parsed.role || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export interface DbUserRow {
  id: string;
  username: string;
  email: string;
  full_name: string;
  role: UserRole;
  department: string;
  job_title: string;
  phone: string;
  avatar_url: string | null;
  password_hash: string;
  password_salt: string;
  is_active: number;
  is_hidden_from_directory: number;
  must_change_password: number;
  custom_permissions_json: string;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export function toPublicUser(row: DbUserRow): UserRecord {
  let customPermissions: string[] = [];
  try {
    customPermissions = JSON.parse(row.custom_permissions_json || '[]') as string[];
  } catch {
    customPermissions = [];
  }
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    department: row.department,
    jobTitle: row.job_title,
    phone: row.phone,
    avatarUrl: row.avatar_url,
    isActive: row.is_active === 1,
    isHiddenFromDirectory: row.is_hidden_from_directory === 1,
    mustChangePassword: row.must_change_password === 1,
    customPermissions,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastLoginAt: row.last_login_at,
  };
}

export function getSetupState(): {
  needsSetup: boolean;
  envPrincipalConfigured: boolean;
  envTechAdvisorConfigured: boolean;
} {
  const envPrincipal = (process.env.PRINCIPAL_ACCESS_PASSCODE || '').trim();
  const envTech = (process.env.TECH_ADVISOR_ACCESS_PASSCODE || '').trim();
  const cfg = db
    .prepare("SELECT value FROM system_config WHERE key = 'bootstrap_completed'")
    .get() as { value: string } | undefined;
  const principalRow = db
    .prepare("SELECT password_hash FROM users WHERE id = 'usr_principal'")
    .get() as { password_hash: string } | undefined;
  const techRow = db
    .prepare("SELECT password_hash FROM users WHERE id = 'usr_tech_advisor'")
    .get() as { password_hash: string } | undefined;

  const hasSavedAdminHashes = Boolean(principalRow?.password_hash) && Boolean(techRow?.password_hash);
  const envBothSet = Boolean(envPrincipal) && Boolean(envTech);

  const needsSetup = !envBothSet && cfg?.value !== '1' && !hasSavedAdminHashes;
  return {
    needsSetup,
    envPrincipalConfigured: Boolean(envPrincipal),
    envTechAdvisorConfigured: Boolean(envTech),
  };
}

export function checkPasscodeForUser(user: DbUserRow, password: string): boolean {
  if (user.password_hash && user.password_salt) {
    return verifyPassword(password, user.password_hash, user.password_salt);
  }

  const envPrincipal = (process.env.PRINCIPAL_ACCESS_PASSCODE || '').trim();
  const envTech = (process.env.TECH_ADVISOR_ACCESS_PASSCODE || '').trim();

  if (user.role === 'principal' && envPrincipal) {
    const a = Buffer.from(password);
    const b = Buffer.from(envPrincipal);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  if (user.role === 'tech_advisor' && envTech) {
    const a = Buffer.from(password);
    const b = Buffer.from(envTech);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  return false;
}

export interface AuthenticatedRequest extends Request {
  authUser?: UserRecord;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Session expired or invalid token.' });
    return;
  }
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub) as DbUserRow | undefined;
  if (!row || row.is_active !== 1) {
    res.status(401).json({ error: 'Account is inactive or unavailable.' });
    return;
  }
  req.authUser = toPublicUser(row);
  next();
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser || !isAdminRole(req.authUser.role)) {
    res.status(403).json({ error: 'Administrator authorization required.' });
    return;
  }
  next();
}

export function requireTechAdvisor(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser || req.authUser.role !== 'tech_advisor') {
    res.status(403).json({ error: 'Tech Advisor Super Administrator access required.' });
    return;
  }
  next();
}

export function recordLoginAudit(user: UserRecord, portal: string): void {
  writeAuditLog({
    userId: user.id,
    userName: user.fullName,
    userRole: user.role,
    action: 'USER_LOGIN',
    module: 'authentication',
    affectedRecord: user.id,
    metadata: { portal },
  });
}
