import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import type Database from 'better-sqlite3';
import type { AuthUser, TeachingAssignment, UserRole } from '../src/types/academic.ts';

const TOKEN_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(plain: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(plain, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function generateSessionToken(): string {
  const raw = crypto.randomBytes(32).toString('hex');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(raw).digest('hex');
  return `${raw}.${sig}`;
}

export function verifyTokenFormat(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [raw, sig] = parts;
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(raw).digest('hex');
  const a = Buffer.from(sig, 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function generateId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

export function generateUsername(fullName: string, existingUsernames: Set<string>): string {
  // Strip academic titles cleanly
  const cleaned = fullName
    .replace(/,.*$/, '')
    .replace(/\b(S\.Pd|S\.Si|S\.S|S\.E|SE|S\.P\.W\.K|Gr|M\.Pd|Teol)\b\.?/gi, '')
    .replace(/[^a-zA-Z\s]/g, ' ')
    .trim()
    .toLowerCase();

  const parts = cleaned.split(/\s+/).filter(Boolean);
  let base = 'guru';
  if (parts.length >= 2) {
    base = `${parts[0][0]}.${parts[parts.length - 1]}`;
  } else if (parts.length === 1) {
    base = parts[0];
  }
  base = base.slice(0, 18);

  let candidate = base;
  let counter = 2;
  while (existingUsernames.has(candidate)) {
    candidate = `${base}${counter}`;
    counter++;
  }
  existingUsernames.add(candidate);
  return candidate;
}

export function generateInitialPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  token?: string;
}

export function hydrateAuthUser(db: Database.Database, userId: string): AuthUser | null {
  const row = db
    .prepare(
      `SELECT id, username, full_name, role, teacher_id, is_active, must_change_password
       FROM users WHERE id = ?`
    )
    .get(userId) as
    | {
        id: string;
        username: string;
        full_name: string;
        role: UserRole;
        teacher_id: string | null;
        is_active: number;
        must_change_password: number;
      }
    | undefined;

  if (!row || !row.is_active) return null;

  const settings = db
    .prepare(`SELECT active_academic_year_id FROM school_settings LIMIT 1`)
    .get() as { active_academic_year_id: string } | undefined;
  const activeYearId = settings?.active_academic_year_id || '';

  let homeroomClassId: string | null = null;
  let homeroomClassName: string | null = null;
  let assignments: TeachingAssignment[] = [];

  if (row.teacher_id) {
    const hr = db
      .prepare(
        `SELECT ha.class_id, c.name AS class_name
         FROM homeroom_assignments ha
         JOIN classes c ON c.id = ha.class_id
         WHERE ha.teacher_id = ? AND ha.academic_year_id = ?
         LIMIT 1`
      )
      .get(row.teacher_id, activeYearId) as { class_id: string; class_name: string } | undefined;

    if (hr) {
      homeroomClassId = hr.class_id;
      homeroomClassName = hr.class_name;
    }

    const assignRows = db
      .prepare(
        `SELECT ta.id, ta.teacher_id, t.full_name AS teacher_name,
                ta.subject_id, s.name AS subject_name,
                ta.class_id, c.name AS class_name,
                ta.academic_year_id
         FROM teaching_assignments ta
         JOIN teachers t ON t.id = ta.teacher_id
         JOIN subjects s ON s.id = ta.subject_id
         JOIN classes c ON c.id = ta.class_id
         WHERE ta.teacher_id = ?
         ORDER BY c.name, s.name`
      )
      .all(row.teacher_id) as Array<{
      id: string;
      teacher_id: string;
      teacher_name: string;
      subject_id: string;
      subject_name: string;
      class_id: string;
      class_name: string;
      academic_year_id: string;
    }>;

    assignments = assignRows.map((a) => ({
      id: a.id,
      teacherId: a.teacher_id,
      teacherName: a.teacher_name,
      subjectId: a.subject_id,
      subjectName: a.subject_name,
      classId: a.class_id,
      className: a.class_name,
      academicYearId: a.academic_year_id,
    }));
  }

  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    teacherId: row.teacher_id,
    mustChangePassword: Boolean(row.must_change_password),
    homeroomClassId,
    homeroomClassName,
    assignments,
  };
}

export function createAuthMiddleware(db: Database.Database) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Sesi tidak ditemukan. Silakan masuk kembali.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    if (!verifyTokenFormat(token)) {
      res.status(401).json({ error: 'Token sesi tidak valid.' });
      return;
    }
    const session = db
      .prepare(`SELECT user_id, expires_at FROM sessions WHERE token = ?`)
      .get(token) as { user_id: string; expires_at: string } | undefined;

    if (!session || new Date(session.expires_at).getTime() < Date.now()) {
      if (session) {
        db.prepare(`DELETE FROM sessions WHERE token = ?`).run(token);
      }
      res.status(401).json({ error: 'Sesi Anda telah berakhir. Silakan login kembali.' });
      return;
    }

    const user = hydrateAuthUser(db, session.user_id);
    if (!user) {
      res.status(401).json({ error: 'Akun tidak aktif atau tidak ditemukan.' });
      return;
    }

    req.user = user;
    req.token = token;
    next();
  };
}

export function requireRoles(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Autentikasi diperlukan.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Anda tidak memiliki hak akses untuk tindakan ini.' });
      return;
    }
    next();
  };
}

export function logActivity(
  db: Database.Database,
  params: {
    user: { id: string | null; username: string; fullName: string; role: string };
    action: string;
    entityType: string;
    entityId?: string;
    detail: string;
    oldValue?: string | null;
    newValue?: string | null;
  }
) {
  db.prepare(
    `INSERT INTO activity_logs
      (id, user_id, username, user_full_name, role, action, entity_type, entity_id, detail, old_value, new_value, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    generateId('LOG'),
    params.user.id,
    params.user.username,
    params.user.fullName,
    params.user.role,
    params.action,
    params.entityType,
    params.entityId || '',
    params.detail,
    params.oldValue ?? null,
    params.newValue ?? null,
    new Date().toISOString()
  );
}
