import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db, DEFAULT_TENANT_ID } from './db';
import type { UserRole } from '../src/shared/types';

// Ephemeral fallback signing key when SESSION_SECRET env var is unset
const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env.SESSION_SECRET?.trim() || EPHEMERAL_SECRET;
}

export const SESSION_COOKIE_NAME = 'leadflow_session';

export interface AuthUser {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  role: UserRole;
  designation: string;
  avatarColor: string;
}

export interface AuthRequest extends Request {
  user?: AuthUser;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function verifyEnvPasscode(candidate: string): boolean {
  const envCode = process.env.ADMIN_DEMO_PASSCODE?.trim();
  if (!envCode) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(envCode);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

interface TokenPayload {
  uid: string;
  tid: string;
  role: UserRole;
  exp: number;
}

export function createSessionToken(user: { id: string; tenantId: string; role: UserRole }): string {
  const payload: TokenPayload = {
    uid: user.id,
    tid: user.tenantId,
    role: user.role,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7, // 7 days
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.uid || !parsed.tid || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    out[key] = val;
  }
  return out;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    (req.headers.origin || '').startsWith('https://');
  const attributes = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${60 * 60 * 24 * 7}`,
  ];
  if (isHttps) {
    attributes.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attributes.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attributes.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    (req.headers.origin || '').startsWith('https://');
  const attributes = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    attributes.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attributes.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attributes.join('; '));
}

export function isWorkspaceInitialized(): boolean {
  if (process.env.ADMIN_DEMO_PASSCODE?.trim()) {
    return true;
  }
  const adminRow = db
    .prepare(
      `SELECT password_hash FROM users WHERE tenant_id = ? AND role = 'ADMIN' AND deleted_at IS NULL LIMIT 1`
    )
    .get(DEFAULT_TENANT_ID) as { password_hash: string | null } | undefined;
  return Boolean(adminRow?.password_hash);
}

export function csrfGuard(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }
  const xRequestedWith = req.headers['x-requested-with'];
  if (xRequestedWith === 'XMLHttpRequest') {
    next();
    return;
  }
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) {
        next();
        return;
      }
    } catch {
      // fall through to 403
    }
  }
  res.status(403).json({ error: 'CSRF validation failed: missing trusted origin or header.' });
}

export function resolveSessionUser(req: Request): AuthUser | null {
  const authHeader = req.headers.authorization;
  let token: string | null = null;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice('Bearer '.length).trim();
  } else {
    const cookies = parseCookies(req.headers.cookie);
    token = cookies[SESSION_COOKIE_NAME] || null;
  }

  if (!token) return null;
  const verified = verifySessionToken(token);
  if (!verified) return null;

  const userRow = db
    .prepare(
      `SELECT id, tenant_id, name, email, role, designation, avatar_color, is_active
       FROM users WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`
    )
    .get(verified.uid, verified.tid) as
    | {
        id: string;
        tenant_id: string;
        name: string;
        email: string;
        role: UserRole;
        designation: string;
        avatar_color: string;
        is_active: number;
      }
    | undefined;

  if (!userRow || !userRow.is_active) return null;

  return {
    id: userRow.id,
    tenantId: userRow.tenant_id,
    name: userRow.name,
    email: userRow.email,
    role: userRow.role,
    designation: userRow.designation,
    avatarColor: userRow.avatar_color,
  };
}

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  const user = resolveSessionUser(req);
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  req.user = user;
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Forbidden: insufficient role permissions.' });
      return;
    }
    next();
  };
}

// Simple sliding-window rate limiter per IP
const rateBuckets = new Map<string, number[]>();

export function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${req.ip || 'local'}:${req.baseUrl}`;
    const now = Date.now();
    const history = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (history.length >= maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
      return;
    }
    history.push(now);
    rateBuckets.set(key, history);
    next();
  };
}

export function logAudit(
  tenantId: string,
  actorId: string,
  actorName: string,
  action: string,
  entityType: string,
  entityId: string,
  details: string
): void {
  db.prepare(
    `INSERT INTO audit_logs (id, tenant_id, actor_id, actor_name, action, entity_type, entity_id, details)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), tenantId, actorId, actorName, action, entityType, entityId, details);
}
