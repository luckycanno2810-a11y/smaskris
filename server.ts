import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import { initDatabase, getDbPath } from './server/db.ts';
import { AcademicRealtimeHub } from './server/realtime.ts';
import {
  AuthedRequest,
  createAuthMiddleware,
  generateId,
  generateInitialPassword,
  generateSessionToken,
  generateUsername,
  hashPassword,
  hydrateAuthUser,
  logActivity,
  requireRoles,
  verifyPassword,
} from './server/auth.ts';
import {
  buildAll22SheetsPayload,
  buildLegerForClass,
  getAssessmentConfig,
  getCpsForContext,
  getGradebookData,
  getKktpValue,
  getPredicateRules,
  getSchoolSettings,
  recalculateContext,
} from './server/academicService.ts';
import {
  ALL_COMPONENT_CODES,
  ComponentCode,
  LegerStudentRow,
  UserRole,
} from './src/types/academic.ts';
import {
  computeCpSourceSignature,
  generateReportDescription,
} from './src/lib/grading.ts';

const db = initDatabase();
const app = express();
const httpServer = http.createServer(app);
const realtime = new AcademicRealtimeHub(httpServer, db);
const PORT = 3000;

app.use(express.json({ limit: '12mb' }));

const requireAuth = createAuthMiddleware(db);

// Helper: verify teacher is allowed to access (subjectId, classId)
function canAccessSubjectClass(
  user: NonNullable<AuthedRequest['user']>,
  subjectId: string,
  classId: string,
  academicYearId: string,
  forWrite: boolean
): boolean {
  if (user.role === 'admin') return true;
  if (user.role === 'kepala_sekolah') return !forWrite;
  if (!user.teacherId) return false;

  const assigned = db
    .prepare(
      `SELECT 1 FROM teaching_assignments
       WHERE teacher_id = ? AND subject_id = ? AND class_id = ? AND academic_year_id = ?`
    )
    .get(user.teacherId, subjectId, classId, academicYearId);
  if (assigned) return true;

  // Homeroom teacher may READ subjects in their homeroom class, NEVER write other teachers' grades
  if (!forWrite) {
    const isHomeroom = db
      .prepare(
        `SELECT 1 FROM homeroom_assignments
         WHERE teacher_id = ? AND class_id = ? AND academic_year_id = ?`
      )
      .get(user.teacherId, classId, academicYearId);
    if (isHomeroom) return true;
  }
  return false;
}

function canAccessClassOverview(
  user: NonNullable<AuthedRequest['user']>,
  classId: string,
  academicYearId: string
): boolean {
  if (user.role === 'admin' || user.role === 'kepala_sekolah') return true;
  if (!user.teacherId) return false;
  const isHomeroom = db
    .prepare(
      `SELECT 1 FROM homeroom_assignments
       WHERE teacher_id = ? AND class_id = ? AND academic_year_id = ?`
    )
    .get(user.teacherId, classId, academicYearId);
  return Boolean(isHomeroom);
}

const DAY_NAMES_ID: Record<number, string> = {
  1: 'Senin',
  2: 'Selasa',
  3: 'Rabu',
  4: 'Kamis',
  5: 'Jumat',
  6: 'Sabtu',
  7: 'Minggu',
};

const publicJournalLimiter = new Map<string, { count: number; resetAt: number }>();

function checkPublicJournalRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = publicJournalLimiter.get(ip);
  if (!entry || entry.resetAt < now) {
    publicJournalLimiter.set(ip, { count: 1, resetAt: now + 10 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 40) return false;
  entry.count += 1;
  return true;
}

function getIsoDayOfWeek(dateStr: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return 1;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const jsDay = d.getUTCDay(); // 0=Sun..6=Sat
  return jsDay === 0 ? 7 : jsDay;
}

function querySchedules(academicYearId: string, semesterId: string, classId?: string, dayOfWeek?: number) {
  let sql = `
    SELECT cs.*, c.name AS class_name, s.code AS subject_code, s.name AS subject_name, t.full_name AS teacher_name
    FROM class_schedules cs
    JOIN classes c ON c.id = cs.class_id
    JOIN subjects s ON s.id = cs.subject_id
    JOIN teachers t ON t.id = cs.teacher_id
    WHERE cs.academic_year_id = ? AND cs.semester_id = ?`;
  const params: any[] = [academicYearId, semesterId];
  if (classId) {
    sql += ` AND cs.class_id = ?`;
    params.push(classId);
  }
  if (dayOfWeek && dayOfWeek >= 1 && dayOfWeek <= 6) {
    sql += ` AND cs.day_of_week = ?`;
    params.push(dayOfWeek);
  }
  sql += ` ORDER BY cs.day_of_week ASC, cs.period_number ASC, c.id ASC`;
  const rows = db.prepare(sql).all(...params) as any[];
  return rows.map((r) => ({
    id: r.id,
    academicYearId: r.academic_year_id,
    semesterId: r.semester_id,
    dayOfWeek: r.day_of_week,
    dayName: DAY_NAMES_ID[r.day_of_week] || 'Senin',
    periodNumber: r.period_number,
    startTime: r.start_time,
    endTime: r.end_time,
    classId: r.class_id,
    className: r.class_name,
    subjectId: r.subject_id,
    subjectCode: r.subject_code,
    subjectName: r.subject_name,
    teacherId: r.teacher_id,
    teacherName: r.teacher_name,
    room: r.room,
    notes: r.notes,
  }));
}

function queryJournals(
  academicYearId: string,
  semesterId: string,
  opts?: { journalDate?: string; classId?: string; teacherId?: string; limit?: number }
) {
  let sql = `
    SELECT tj.*, c.name AS class_name, s.code AS subject_code, s.name AS subject_name, t.full_name AS teacher_name
    FROM teaching_journals tj
    JOIN classes c ON c.id = tj.class_id
    JOIN subjects s ON s.id = tj.subject_id
    JOIN teachers t ON t.id = tj.teacher_id
    WHERE tj.academic_year_id = ? AND tj.semester_id = ?`;
  const params: any[] = [academicYearId, semesterId];
  if (opts?.journalDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.journalDate)) {
    sql += ` AND tj.journal_date = ?`;
    params.push(opts.journalDate);
  }
  if (opts?.classId) {
    sql += ` AND tj.class_id = ?`;
    params.push(opts.classId);
  }
  if (opts?.teacherId) {
    sql += ` AND tj.teacher_id = ?`;
    params.push(opts.teacherId);
  }
  const lim = Math.min(200, Math.max(10, Number(opts?.limit || 80)));
  sql += ` ORDER BY tj.journal_date DESC, tj.created_at DESC LIMIT ?`;
  params.push(lim);

  const rows = db.prepare(sql).all(...params) as any[];
  const journalIds = rows.map((r) => r.id);
  const attByJournal = new Map<
    string,
    Array<{ studentId: string; studentName: string; gender: 'L' | 'P'; status: 'H' | 'S' | 'I' | 'A' }>
  >();

  if (journalIds.length > 0) {
    const placeholders = journalIds.map(() => '?').join(',');
    const attRows = db
      .prepare(
        `SELECT ja.journal_id, ja.student_id, ja.status, st.full_name, st.gender
         FROM journal_attendances ja
         JOIN students st ON st.id = ja.student_id
         WHERE ja.journal_id IN (${placeholders})
         ORDER BY LOWER(st.full_name) ASC`
      )
      .all(...journalIds) as any[];

    for (const a of attRows) {
      const list = attByJournal.get(a.journal_id) || [];
      list.push({
        studentId: a.student_id,
        studentName: a.full_name,
        gender: a.gender === 'P' ? 'P' : 'L',
        status: a.status,
      });
      attByJournal.set(a.journal_id, list);
    }
  }

  return rows.map((r) => ({
    id: r.id,
    academicYearId: r.academic_year_id,
    semesterId: r.semester_id,
    journalDate: r.journal_date,
    dayOfWeek: r.day_of_week,
    dayName: DAY_NAMES_ID[r.day_of_week] || 'Senin',
    periodLabel: r.period_label,
    classId: r.class_id,
    className: r.class_name,
    subjectId: r.subject_id,
    subjectCode: r.subject_code,
    subjectName: r.subject_name,
    teacherId: r.teacher_id,
    teacherName: r.teacher_name,
    scheduleId: r.schedule_id || null,
    topic: r.topic,
    activities: r.activities,
    presentCount: r.present_count,
    sickCount: r.sick_count,
    permitCount: r.permit_count,
    absentCount: r.absent_count,
    notes: r.notes,
    createdByUserId: r.created_by_user_id || null,
    createdAt: r.created_at,
    studentAttendances: attByJournal.get(r.id) || [],
  }));
}

function validateAndInsertJournal(
  body: any,
  settings: ReturnType<typeof getSchoolSettings>,
  actorUser?: NonNullable<AuthedRequest['user']>
): { ok: true; id: string } | { ok: false; status: number; error: string } {
  const journalDate = String(body?.journalDate || '').trim();
  const classId = String(body?.classId || '').trim();
  const subjectId = String(body?.subjectId || '').trim();
  const teacherId = String(body?.teacherId || '').trim();
  const periodLabel = String(body?.periodLabel || '').trim().slice(0, 40);
  const topic = String(body?.topic || '').trim().slice(0, 300);
  const activities = String(body?.activities || '').trim().slice(0, 1000);
  const notes = String(body?.notes || '').trim().slice(0, 500);
  const scheduleId = body?.scheduleId ? String(body.scheduleId).trim() : null;

  let presentCount = Math.max(0, Math.min(200, Math.floor(Number(body?.presentCount ?? 0) || 0)));
  let sickCount = Math.max(0, Math.min(200, Math.floor(Number(body?.sickCount ?? 0) || 0)));
  let permitCount = Math.max(0, Math.min(200, Math.floor(Number(body?.permitCount ?? 0) || 0)));
  let absentCount = Math.max(0, Math.min(200, Math.floor(Number(body?.absentCount ?? 0) || 0)));

  if (!/^\d{4}-\d{2}-\d{2}$/.test(journalDate)) {
    return { ok: false, status: 400, error: 'Tanggal jurnal tidak valid (gunakan format YYYY-MM-DD).' };
  }
  if (!classId || !subjectId || !teacherId) {
    return { ok: false, status: 400, error: 'Kelas, mata pelajaran, dan guru pengampu wajib dipilih.' };
  }
  if (topic.length < 3) {
    return { ok: false, status: 400, error: 'Materi / pokok bahasan wajib diisi minimal 3 karakter.' };
  }

  const classRow = db.prepare(`SELECT id, name FROM classes WHERE id = ?`).get(classId) as any;
  const subjRow = db.prepare(`SELECT id, name FROM subjects WHERE id = ?`).get(subjectId) as any;
  const teacherRow = db
    .prepare(`SELECT id, full_name FROM teachers WHERE id = ? AND is_active = 1`)
    .get(teacherId) as any;

  if (!classRow || !subjRow || !teacherRow) {
    return { ok: false, status: 400, error: 'Data kelas, mata pelajaran, atau guru tidak ditemukan.' };
  }

  let validScheduleId: string | null = null;
  if (scheduleId) {
    const sch = db.prepare(`SELECT id FROM class_schedules WHERE id = ?`).get(scheduleId);
    if (sch) validScheduleId = scheduleId;
  }

  // Validate optional per-student attendance list against actual students in the selected class
  const rawAtt = Array.isArray(body?.studentAttendances) ? body.studentAttendances : [];
  const validStudentAttendances: Array<{ studentId: string; status: 'H' | 'S' | 'I' | 'A' }> = [];
  if (rawAtt.length > 0) {
    const classStudentIds = new Set(
      (
        db
          .prepare(`SELECT id FROM students WHERE class_id = ? AND is_active = 1`)
          .all(classId) as Array<{ id: string }>
      ).map((s) => s.id)
    );
    const seen = new Set<string>();
    for (const item of rawAtt) {
      const sid = String(item?.studentId || '').trim();
      const status = String(item?.status || 'H').trim().toUpperCase();
      if (!classStudentIds.has(sid) || seen.has(sid)) continue;
      if (status !== 'H' && status !== 'S' && status !== 'I' && status !== 'A') continue;
      seen.add(sid);
      validStudentAttendances.push({ studentId: sid, status: status as 'H' | 'S' | 'I' | 'A' });
    }

    if (validStudentAttendances.length > 0) {
      presentCount = validStudentAttendances.filter((x) => x.status === 'H').length;
      sickCount = validStudentAttendances.filter((x) => x.status === 'S').length;
      permitCount = validStudentAttendances.filter((x) => x.status === 'I').length;
      absentCount = validStudentAttendances.filter((x) => x.status === 'A').length;
    }
  }

  const id = generateId('JRN');
  const dayOfWeek = getIsoDayOfWeek(journalDate);
  const nowIso = new Date().toISOString();

  const insertJournal = db.prepare(
    `INSERT INTO teaching_journals (
      id, academic_year_id, semester_id, journal_date, day_of_week, period_label,
      class_id, subject_id, teacher_id, schedule_id, topic, activities,
      present_count, sick_count, permit_count, absent_count, notes, created_by_user_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertAtt = db.prepare(
    `INSERT INTO journal_attendances (id, journal_id, student_id, status) VALUES (?, ?, ?, ?)`
  );

  db.transaction(() => {
    insertJournal.run(
      id,
      settings.activeAcademicYearId,
      settings.activeSemesterId,
      journalDate,
      dayOfWeek,
      periodLabel || 'Jam Pelajaran',
      classId,
      subjectId,
      teacherId,
      validScheduleId,
      topic,
      activities,
      presentCount,
      sickCount,
      permitCount,
      absentCount,
      notes,
      actorUser?.id || null,
      nowIso
    );
    for (const att of validStudentAttendances) {
      insertAtt.run(generateId('ABS'), id, att.studentId, att.status);
    }
  })();

  if (actorUser) {
    logActivity(db, {
      user: actorUser,
      action: 'INPUT_JURNAL_MENGAJAR',
      entityType: 'TEACHING_JOURNAL',
      entityId: id,
      detail: `${teacherRow.full_name} mengisi jurnal ${subjRow.name} kelas ${classRow.name} (${journalDate})`,
    });
  }

  realtime.broadcast('journals:updated', { id, classId, subjectId, teacherId, journalDate }, actorUser);

  return { ok: true, id };
}

// ==================== PUBLIC / IDENTITY & PORTAL JADWAL-JURNAL ====================

app.get('/api/public/school', (_req, res) => {
  const settings = getSchoolSettings(db);
  const year = db
    .prepare(`SELECT * FROM academic_years WHERE id = ?`)
    .get(settings.activeAcademicYearId) as any;
  const sem = db
    .prepare(`SELECT * FROM semesters WHERE id = ?`)
    .get(settings.activeSemesterId) as any;

  res.json({
    settings,
    activeYear: year
      ? { id: year.id, name: year.name, isActive: Boolean(year.is_active) }
      : null,
    activeSemester: sem
      ? {
          id: sem.id,
          name: sem.name,
          isActive: Boolean(sem.is_active),
          isGradingOpen: Boolean(sem.is_grading_open),
          gradingDeadline: sem.grading_deadline,
        }
      : null,
  });
});

app.get('/api/public/portal', (req, res) => {
  const settings = getSchoolSettings(db);
  const year = db
    .prepare(`SELECT * FROM academic_years WHERE id = ?`)
    .get(settings.activeAcademicYearId) as any;
  const sem = db
    .prepare(`SELECT * FROM semesters WHERE id = ?`)
    .get(settings.activeSemesterId) as any;

  const classRows = db
    .prepare(
      `SELECT c.id, c.name, c.grade_level, c.track,
              (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id AND s.is_active = 1) AS student_count,
              (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id AND s.is_active = 1 AND s.gender = 'L') AS male_count,
              (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id AND s.is_active = 1 AND s.gender = 'P') AS female_count,
              (SELECT COUNT(*) FROM subject_classes sc WHERE sc.class_id = c.id) AS subject_count,
              ht.full_name AS homeroom_teacher_name
       FROM classes c
       LEFT JOIN homeroom_assignments ha ON ha.class_id = c.id AND ha.academic_year_id = ?
       LEFT JOIN teachers ht ON ht.id = ha.teacher_id
       ORDER BY c.id ASC`
    )
    .all(settings.activeAcademicYearId) as any[];

  // Aggregate real attendance per class from teaching_journals (today + active semester)
  const nowDt = new Date();
  const todayIso = `${nowDt.getFullYear()}-${String(nowDt.getMonth() + 1).padStart(2, '0')}-${String(nowDt.getDate()).padStart(2, '0')}`;

  const semesterAttRows = db
    .prepare(
      `SELECT class_id,
              COUNT(*) AS journal_count,
              COALESCE(SUM(present_count), 0) AS present_total,
              COALESCE(SUM(sick_count), 0) AS sick_total,
              COALESCE(SUM(permit_count), 0) AS permit_total,
              COALESCE(SUM(absent_count), 0) AS absent_total
       FROM teaching_journals
       WHERE academic_year_id = ? AND semester_id = ?
       GROUP BY class_id`
    )
    .all(settings.activeAcademicYearId, settings.activeSemesterId) as any[];

  const todayAttRows = db
    .prepare(
      `SELECT class_id,
              COUNT(*) AS journal_count,
              COALESCE(SUM(present_count), 0) AS present_total,
              COALESCE(SUM(sick_count), 0) AS sick_total,
              COALESCE(SUM(permit_count), 0) AS permit_total,
              COALESCE(SUM(absent_count), 0) AS absent_total
       FROM teaching_journals
       WHERE academic_year_id = ? AND semester_id = ? AND journal_date = ?
       GROUP BY class_id`
    )
    .all(settings.activeAcademicYearId, settings.activeSemesterId, todayIso) as any[];

  const gradeAggRows = db
    .prepare(
      `SELECT class_id,
              COUNT(*) AS graded_count,
              ROUND(AVG(final_score), 1) AS avg_score
       FROM final_grades
       WHERE academic_year_id = ? AND semester_id = ? AND final_score IS NOT NULL
       GROUP BY class_id`
    )
    .all(settings.activeAcademicYearId, settings.activeSemesterId) as any[];

  const semesterAttMap = new Map(semesterAttRows.map((r) => [r.class_id, r]));
  const todayAttMap = new Map(todayAttRows.map((r) => [r.class_id, r]));
  const gradeAggMap = new Map(gradeAggRows.map((r) => [r.class_id, r]));

  const buildAttBucket = (row: any) => {
    const present = Number(row?.present_total || 0);
    const sick = Number(row?.sick_total || 0);
    const permit = Number(row?.permit_total || 0);
    const absent = Number(row?.absent_total || 0);
    const total = present + sick + permit + absent;
    return {
      journals: Number(row?.journal_count || 0),
      present,
      sick,
      permit,
      absent,
      attendanceRate: total > 0 ? Math.round((present / total) * 1000) / 10 : null,
    };
  };

  // Public portal exposes only teacher id, name, position (no NIP, no user credentials)
  const teacherRows = db
    .prepare(
      `SELECT id, full_name, position FROM teachers WHERE is_active = 1 ORDER BY LOWER(full_name) ASC`
    )
    .all() as any[];

  const subjectRows = db
    .prepare(`SELECT id, code, name, category FROM subjects ORDER BY name ASC`)
    .all() as any[];

  const assignmentRows = db
    .prepare(
      `SELECT ta.teacher_id, ta.subject_id, ta.class_id
       FROM teaching_assignments ta
       WHERE ta.academic_year_id = ?`
    )
    .all(settings.activeAcademicYearId) as any[];

  // Minimal class student roster (id, fullName, gender, classId) sorted A-Z for journal attendance checklist (no NIS/NISN)
  const studentRows = db
    .prepare(
      `SELECT id, full_name, gender, class_id
       FROM students
       WHERE is_active = 1
       ORDER BY LOWER(full_name) ASC`
    )
    .all() as any[];

  const journalDate = typeof req.query.date === 'string' ? req.query.date.trim() : undefined;
  const filterClassId = typeof req.query.classId === 'string' ? req.query.classId.trim() : undefined;
  const filterTeacherId = typeof req.query.teacherId === 'string' ? req.query.teacherId.trim() : undefined;

  const schedules = querySchedules(
    settings.activeAcademicYearId,
    settings.activeSemesterId
  );
  const journals = queryJournals(settings.activeAcademicYearId, settings.activeSemesterId, {
    journalDate: journalDate || undefined,
    classId: filterClassId || undefined,
    teacherId: filterTeacherId || undefined,
    limit: 250,
  });

  const classesPayload = classRows.map((c) => {
    const attToday = buildAttBucket(todayAttMap.get(c.id));
    const attSem = buildAttBucket(semesterAttMap.get(c.id));
    const gAgg = gradeAggMap.get(c.id);
    return {
      id: c.id,
      name: c.name,
      gradeLevel: c.grade_level,
      track: c.track,
      studentCount: c.student_count,
      maleCount: c.male_count,
      femaleCount: c.female_count,
      subjectCount: c.subject_count,
      homeroomTeacherName: c.homeroom_teacher_name || null,
      attendanceToday: attToday,
      attendanceSemester: attSem,
      gradedCount: Number(gAgg?.graded_count || 0),
      avgFinalScore: gAgg?.avg_score !== null && gAgg?.avg_score !== undefined ? Number(gAgg.avg_score) : null,
    };
  });

  const sumAtt = (list: Array<ReturnType<typeof buildAttBucket>>) => {
    const journalsCount = list.reduce((a, b) => a + b.journals, 0);
    const present = list.reduce((a, b) => a + b.present, 0);
    const sick = list.reduce((a, b) => a + b.sick, 0);
    const permit = list.reduce((a, b) => a + b.permit, 0);
    const absent = list.reduce((a, b) => a + b.absent, 0);
    const total = present + sick + permit + absent;
    return {
      journals: journalsCount,
      present,
      sick,
      permit,
      absent,
      attendanceRate: total > 0 ? Math.round((present / total) * 1000) / 10 : null,
    };
  };

  res.json({
    settings: {
      schoolName: settings.schoolName,
      appName: settings.appName,
      address: settings.address,
      location: settings.location,
      principalName: settings.principalName,
      logoUrl: settings.logoUrl,
    },
    activeYear: year ? { id: year.id, name: year.name } : null,
    activeSemester: sem
      ? { id: sem.id, name: sem.name, isGradingOpen: Boolean(sem.is_grading_open) }
      : null,
    classes: classesPayload,
    attendanceSummary: {
      today: sumAtt(classesPayload.map((c) => c.attendanceToday)),
      semester: sumAtt(classesPayload.map((c) => c.attendanceSemester)),
    },
    teachers: teacherRows.map((t) => ({
      id: t.id,
      fullName: t.full_name,
      position: t.position,
    })),
    subjects: subjectRows.map((s) => ({
      id: s.id,
      code: s.code,
      name: s.name,
      category: s.category,
    })),
    assignments: assignmentRows.map((a) => ({
      teacherId: a.teacher_id,
      subjectId: a.subject_id,
      classId: a.class_id,
    })),
    students: studentRows.map((st) => ({
      id: st.id,
      fullName: st.full_name,
      gender: st.gender === 'P' ? 'P' : 'L',
      classId: st.class_id,
    })),
    schedules,
    journals,
  });
});

app.post('/api/public/journals', (req, res) => {
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkPublicJournalRateLimit(clientIp)) {
    res.status(429).json({ error: 'Terlalu banyak pengiriman jurnal dalam waktu singkat. Coba lagi nanti.' });
    return;
  }
  const settings = getSchoolSettings(db);
  const result = validateAndInsertJournal(req.body, settings);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json({ ok: true, id: result.id });
});

app.get('/api/public/attendance-report', (req, res) => {
  const settings = getSchoolSettings(db);
  const year = db
    .prepare(`SELECT id, name FROM academic_years WHERE id = ?`)
    .get(settings.activeAcademicYearId) as any;
  const sem = db
    .prepare(`SELECT id, name FROM semesters WHERE id = ?`)
    .get(settings.activeSemesterId) as any;

  const classId = typeof req.query.classId === 'string' ? req.query.classId.trim() : '';
  const teacherId = typeof req.query.teacherId === 'string' ? req.query.teacherId.trim() : '';
  const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom.trim() : '';
  const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo.trim() : '';

  const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (dateFrom && !isoDateRegex.test(dateFrom)) {
    res.status(400).json({ error: 'Format tanggal awal tidak valid (gunakan YYYY-MM-DD).' });
    return;
  }
  if (dateTo && !isoDateRegex.test(dateTo)) {
    res.status(400).json({ error: 'Format tanggal akhir tidak valid (gunakan YYYY-MM-DD).' });
    return;
  }

  // Query active students (no NIS/NISN on public endpoint) ordered by class order then A-Z name
  const studentSqlParams: any[] = [];
  let studentSql = `
    SELECT st.id, st.full_name, st.gender, st.class_id, c.name AS class_name
    FROM students st
    JOIN classes c ON c.id = st.class_id
    WHERE st.is_active = 1
  `;
  if (classId) {
    studentSql += ` AND st.class_id = ?`;
    studentSqlParams.push(classId);
  }
  studentSql += `
    ORDER BY
      CASE c.name
        WHEN 'X-1' THEN 1
        WHEN 'X-2' THEN 2
        WHEN 'XI-IPA' THEN 3
        WHEN 'XI-IPS' THEN 4
        WHEN 'XII-IPA' THEN 5
        WHEN 'XII-IPS' THEN 6
        ELSE 99
      END ASC,
      LOWER(st.full_name) ASC
  `;
  const studentRows = db.prepare(studentSql).all(...studentSqlParams) as any[];

  // Query per-student journal attendance records matching filters
  const attParams: any[] = [settings.activeAcademicYearId, settings.activeSemesterId];
  let attSql = `
    SELECT
      ja.student_id,
      ja.status,
      tj.id AS journal_id,
      tj.journal_date,
      tj.day_of_week,
      tj.period_label,
      s.name AS subject_name,
      t.full_name AS teacher_name
    FROM journal_attendances ja
    JOIN teaching_journals tj ON tj.id = ja.journal_id
    JOIN subjects s ON s.id = tj.subject_id
    JOIN teachers t ON t.id = tj.teacher_id
    WHERE tj.academic_year_id = ? AND tj.semester_id = ?
  `;
  if (classId) {
    attSql += ` AND tj.class_id = ?`;
    attParams.push(classId);
  }
  if (teacherId) {
    attSql += ` AND tj.teacher_id = ?`;
    attParams.push(teacherId);
  }
  if (dateFrom) {
    attSql += ` AND tj.journal_date >= ?`;
    attParams.push(dateFrom);
  }
  if (dateTo) {
    attSql += ` AND tj.journal_date <= ?`;
    attParams.push(dateTo);
  }
  attSql += ` ORDER BY tj.journal_date DESC, tj.created_at DESC`;

  const attRows = db.prepare(attSql).all(...attParams) as any[];

  const perStudentMap = new Map<
    string,
    {
      present: number;
      sick: number;
      permit: number;
      absent: number;
      absenceDetails: Array<{
        journalId: string;
        journalDate: string;
        dayName: string;
        periodLabel: string;
        status: 'S' | 'I' | 'A';
        subjectName: string;
        teacherName: string;
      }>;
    }
  >();

  for (const r of attRows) {
    let bucket = perStudentMap.get(r.student_id);
    if (!bucket) {
      bucket = { present: 0, sick: 0, permit: 0, absent: 0, absenceDetails: [] };
      perStudentMap.set(r.student_id, bucket);
    }
    const status = r.status as 'H' | 'S' | 'I' | 'A';
    if (status === 'H') {
      bucket.present++;
    } else {
      if (status === 'S') bucket.sick++;
      else if (status === 'I') bucket.permit++;
      else if (status === 'A') bucket.absent++;
      bucket.absenceDetails.push({
        journalId: r.journal_id,
        journalDate: r.journal_date,
        dayName: DAY_NAMES_ID[Number(r.day_of_week)] || '',
        periodLabel: r.period_label || '',
        status,
        subjectName: r.subject_name,
        teacherName: r.teacher_name,
      });
    }
  }

  let totalPresent = 0;
  let totalSick = 0;
  let totalPermit = 0;
  let totalAbsent = 0;
  let studentsWithRecords = 0;

  const rows = studentRows.map((st) => {
    const bucket = perStudentMap.get(st.id);
    const presentCount = bucket?.present || 0;
    const sickCount = bucket?.sick || 0;
    const permitCount = bucket?.permit || 0;
    const absentCount = bucket?.absent || 0;
    const totalSessions = presentCount + sickCount + permitCount + absentCount;

    if (totalSessions > 0) studentsWithRecords++;
    totalPresent += presentCount;
    totalSick += sickCount;
    totalPermit += permitCount;
    totalAbsent += absentCount;

    return {
      studentId: st.id,
      studentName: st.full_name,
      gender: st.gender === 'P' ? 'P' : 'L',
      classId: st.class_id,
      className: st.class_name,
      totalSessions,
      presentCount,
      sickCount,
      permitCount,
      absentCount,
      attendanceRate:
        totalSessions > 0 ? Math.round((presentCount / totalSessions) * 1000) / 10 : null,
      absenceDetails: bucket?.absenceDetails || [],
    };
  });

  const totalRecords = totalPresent + totalSick + totalPermit + totalAbsent;

  res.json({
    activeYear: year ? { id: year.id, name: year.name } : null,
    activeSemester: sem ? { id: sem.id, name: sem.name } : null,
    filters: { classId, teacherId, dateFrom, dateTo },
    summary: {
      totalStudents: rows.length,
      studentsWithRecords,
      totalRecords,
      present: totalPresent,
      sick: totalSick,
      permit: totalPermit,
      absent: totalAbsent,
      attendanceRate:
        totalRecords > 0 ? Math.round((totalPresent / totalRecords) * 1000) / 10 : null,
    },
    rows,
  });
});

// Authenticated Schedule & Journal Management
app.get('/api/schedules', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const yearId = String(req.query.academicYearId || settings.activeAcademicYearId);
  const semId = String(req.query.semesterId || settings.activeSemesterId);
  const classId = typeof req.query.classId === 'string' ? req.query.classId : undefined;
  const dayOfWeek = req.query.dayOfWeek ? Number(req.query.dayOfWeek) : undefined;
  res.json({ schedules: querySchedules(yearId, semId, classId, dayOfWeek) });
});

app.post('/api/schedules', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const dayOfWeek = Number(req.body?.dayOfWeek);
  const periodNumber = Number(req.body?.periodNumber);
  const startTime = String(req.body?.startTime || '').trim().slice(0, 10);
  const endTime = String(req.body?.endTime || '').trim().slice(0, 10);
  const classId = String(req.body?.classId || '').trim();
  const subjectId = String(req.body?.subjectId || '').trim();
  const teacherId = String(req.body?.teacherId || '').trim();
  const room = String(req.body?.room || '').trim().slice(0, 60);
  const notes = String(req.body?.notes || '').trim().slice(0, 200);

  if (!Number.isInteger(dayOfWeek) || dayOfWeek < 1 || dayOfWeek > 6) {
    res.status(400).json({ error: 'Hari harus antara Senin (1) sampai Sabtu (6).' });
    return;
  }
  if (!Number.isInteger(periodNumber) || periodNumber < 1 || periodNumber > 12) {
    res.status(400).json({ error: 'Jam pelajaran ke harus antara 1 sampai 12.' });
    return;
  }
  if (!startTime || !endTime || !classId || !subjectId || !teacherId) {
    res.status(400).json({ error: 'Waktu, kelas, mata pelajaran, dan guru wajib diisi.' });
    return;
  }

  const id = generateId('JDW');
  db.prepare(
    `INSERT INTO class_schedules (
      id, academic_year_id, semester_id, day_of_week, period_number,
      start_time, end_time, class_id, subject_id, teacher_id, room, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    settings.activeAcademicYearId,
    settings.activeSemesterId,
    dayOfWeek,
    periodNumber,
    startTime,
    endTime,
    classId,
    subjectId,
    teacherId,
    room,
    notes
  );

  logActivity(db, {
    user: req.user!,
    action: 'TAMBAH_JADWAL',
    entityType: 'CLASS_SCHEDULE',
    entityId: id,
    detail: `Menambah jadwal ${DAY_NAMES_ID[dayOfWeek]} jam ke-${periodNumber} (${startTime}-${endTime})`,
  });
  realtime.broadcast('schedules:updated', { id }, req.user);
  res.json({ ok: true, id });
});

app.delete('/api/schedules/:id', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const { id } = req.params;
  const info = db.prepare(`DELETE FROM class_schedules WHERE id = ?`).run(id);
  if (info.changes === 0) {
    res.status(404).json({ error: 'Jadwal tidak ditemukan.' });
    return;
  }
  logActivity(db, {
    user: req.user!,
    action: 'HAPUS_JADWAL',
    entityType: 'CLASS_SCHEDULE',
    entityId: id,
    detail: `Menghapus entri jadwal ${id}`,
  });
  realtime.broadcast('schedules:updated', { id }, req.user);
  res.json({ ok: true });
});

app.get('/api/journals', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const yearId = String(req.query.academicYearId || settings.activeAcademicYearId);
  const semId = String(req.query.semesterId || settings.activeSemesterId);
  const journalDate = typeof req.query.date === 'string' ? req.query.date : undefined;
  const classId = typeof req.query.classId === 'string' ? req.query.classId : undefined;
  const teacherId = typeof req.query.teacherId === 'string' ? req.query.teacherId : undefined;
  res.json({
    journals: queryJournals(yearId, semId, { journalDate, classId, teacherId, limit: 150 }),
  });
});

app.get('/api/journals/monitoring', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const yearId = String(req.query.academicYearId || settings.activeAcademicYearId);
  const semId = String(req.query.semesterId || settings.activeSemesterId);
  const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

  const todayIso = (() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  })();

  const monitorDate =
    typeof req.query.monitorDate === 'string' && req.query.monitorDate.trim()
      ? req.query.monitorDate.trim()
      : todayIso;
  const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom.trim() : '';
  const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo.trim() : '';
  let classId = typeof req.query.classId === 'string' ? req.query.classId.trim() : '';
  let teacherId = typeof req.query.teacherId === 'string' ? req.query.teacherId.trim() : '';

  if (!isoDateRegex.test(monitorDate)) {
    res.status(400).json({ error: 'Format tanggal pantau harian tidak valid (YYYY-MM-DD).' });
    return;
  }
  if (dateFrom && !isoDateRegex.test(dateFrom)) {
    res.status(400).json({ error: 'Format tanggal awal tidak valid (YYYY-MM-DD).' });
    return;
  }
  if (dateTo && !isoDateRegex.test(dateTo)) {
    res.status(400).json({ error: 'Format tanggal akhir tidak valid (YYYY-MM-DD).' });
    return;
  }

  // Enforce role scoping: pure guru only monitors themselves; wali_kelas defaults/locks to homeroom if requested
  const reqPersona = typeof req.query.persona === 'string' ? req.query.persona.trim() : req.user!.role;
  if (req.user!.role === 'guru' && reqPersona !== 'wali_kelas') {
    if (req.user!.teacherId) teacherId = req.user!.teacherId;
  } else if (req.user!.role === 'wali_kelas' || (req.user!.role === 'guru' && reqPersona === 'wali_kelas')) {
    if (req.user!.homeroomClassId) {
      classId = req.user!.homeroomClassId;
    } else if (req.user!.teacherId) {
      teacherId = req.user!.teacherId;
    }
  }

  const [my, mm, md] = monitorDate.split('-').map(Number);
  const jsDay = new Date(my, mm - 1, md).getDay(); // 0=Sun..6=Sat
  const monitorDayOfWeek = jsDay === 0 ? 7 : jsDay;
  const monitorDayName = DAY_NAMES_ID[monitorDayOfWeek] || 'Minggu';

  // 1. Fetch active teachers & their assignments for this year (filtered by classId/teacherId if set)
  const teacherParams: any[] = [];
  let teacherSql = `
    SELECT id, full_name, position
    FROM teachers
    WHERE is_active = 1
  `;
  if (teacherId) {
    teacherSql += ` AND id = ?`;
    teacherParams.push(teacherId);
  }
  teacherSql += ` ORDER BY LOWER(full_name) ASC`;
  const allTeachers = db.prepare(teacherSql).all(...teacherParams) as any[];

  // Determine effective year for assignments (fallback to latest populated year if new year has none yet)
  const assignCountForYear = (
    db
      .prepare(`SELECT COUNT(*) AS c FROM teaching_assignments WHERE academic_year_id = ?`)
      .get(yearId) as any
  )?.c;
  const effectiveAssignYearId =
    assignCountForYear > 0
      ? yearId
      : (
          db
            .prepare(
              `SELECT academic_year_id FROM teaching_assignments GROUP BY academic_year_id ORDER BY COUNT(*) DESC LIMIT 1`
            )
            .get() as any
        )?.academic_year_id || yearId;

  const assignParams: any[] = [effectiveAssignYearId];
  let assignSql = `
    SELECT ta.teacher_id, s.name AS subject_name, c.name AS class_name, ta.class_id
    FROM teaching_assignments ta
    JOIN subjects s ON s.id = ta.subject_id
    JOIN classes c ON c.id = ta.class_id
    WHERE ta.academic_year_id = ?
  `;
  if (classId) {
    assignSql += ` AND ta.class_id = ?`;
    assignParams.push(classId);
  }
  if (teacherId) {
    assignSql += ` AND ta.teacher_id = ?`;
    assignParams.push(teacherId);
  }
  const assignRows = db.prepare(assignSql).all(...assignParams) as any[];

  const assignByTeacher = new Map<string, { subjects: Set<string>; classes: Set<string> }>();
  for (const a of assignRows) {
    let entry = assignByTeacher.get(a.teacher_id);
    if (!entry) {
      entry = { subjects: new Set(), classes: new Set() };
      assignByTeacher.set(a.teacher_id, entry);
    }
    entry.subjects.add(a.subject_name);
    entry.classes.add(a.class_name);
  }

  // 2. Fetch schedules for the semester (fallback to latest populated semester if new year/semester has none yet)
  const schCountForSem = (
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM class_schedules WHERE academic_year_id = ? AND semester_id = ?`
      )
      .get(yearId, semId) as any
  )?.c;
  let effectiveSchYearId = yearId;
  let effectiveSchSemId = semId;
  if (!schCountForSem) {
    const latestSch = db
      .prepare(
        `SELECT academic_year_id, semester_id FROM class_schedules GROUP BY academic_year_id, semester_id ORDER BY COUNT(*) DESC LIMIT 1`
      )
      .get() as any;
    if (latestSch) {
      effectiveSchYearId = latestSch.academic_year_id;
      effectiveSchSemId = latestSch.semester_id;
    }
  }

  const schParams: any[] = [effectiveSchYearId, effectiveSchSemId];
  let schSql = `
    SELECT cs.*, c.name AS class_name, s.name AS subject_name, t.full_name AS teacher_name
    FROM class_schedules cs
    JOIN classes c ON c.id = cs.class_id
    JOIN subjects s ON s.id = cs.subject_id
    JOIN teachers t ON t.id = cs.teacher_id
    WHERE cs.academic_year_id = ? AND cs.semester_id = ?
  `;
  if (classId) {
    schSql += ` AND cs.class_id = ?`;
    schParams.push(classId);
  }
  if (teacherId) {
    schSql += ` AND cs.teacher_id = ?`;
    schParams.push(teacherId);
  }
  schSql += ` ORDER BY cs.day_of_week ASC, cs.period_number ASC, c.name ASC`;
  const scheduleRows = db.prepare(schSql).all(...schParams) as any[];

  const weeklyCountByTeacher = new Map<string, number>();
  const todayCountByTeacher = new Map<string, number>();
  const todaySchedules: any[] = [];
  for (const s of scheduleRows) {
    weeklyCountByTeacher.set(s.teacher_id, (weeklyCountByTeacher.get(s.teacher_id) || 0) + 1);
    if (Number(s.day_of_week) === monitorDayOfWeek) {
      todaySchedules.push(s);
      todayCountByTeacher.set(s.teacher_id, (todayCountByTeacher.get(s.teacher_id) || 0) + 1);
    }
  }

  // 3. Fetch journals matching period filters
  const jParams: any[] = [yearId, semId];
  let jSql = `
    SELECT
      tj.*,
      c.name AS class_name,
      s.code AS subject_code,
      s.name AS subject_name,
      t.full_name AS teacher_name
    FROM teaching_journals tj
    JOIN classes c ON c.id = tj.class_id
    JOIN subjects s ON s.id = tj.subject_id
    JOIN teachers t ON t.id = tj.teacher_id
    WHERE tj.academic_year_id = ? AND tj.semester_id = ?
  `;
  if (classId) {
    jSql += ` AND tj.class_id = ?`;
    jParams.push(classId);
  }
  if (teacherId) {
    jSql += ` AND tj.teacher_id = ?`;
    jParams.push(teacherId);
  }
  if (dateFrom) {
    jSql += ` AND tj.journal_date >= ?`;
    jParams.push(dateFrom);
  }
  if (dateTo) {
    jSql += ` AND tj.journal_date <= ?`;
    jParams.push(dateTo);
  }
  jSql += ` ORDER BY tj.journal_date DESC, tj.created_at DESC LIMIT 400`;
  const journalRows = db.prepare(jSql).all(...jParams) as any[];

  // Also fetch journals specifically on monitorDate (even if outside dateFrom/dateTo) for daily schedule compliance
  const monParams: any[] = [yearId, semId, monitorDate];
  let monSql = `
    SELECT * FROM teaching_journals
    WHERE academic_year_id = ? AND semester_id = ? AND journal_date = ?
  `;
  if (classId) {
    monSql += ` AND class_id = ?`;
    monParams.push(classId);
  }
  if (teacherId) {
    monSql += ` AND teacher_id = ?`;
    monParams.push(teacherId);
  }
  monSql += ` ORDER BY created_at DESC`;
  const monitorDateJournals = db.prepare(monSql).all(...monParams) as any[];

  const todaySubmittedByTeacher = new Map<string, number>();
  for (const mj of monitorDateJournals) {
    todaySubmittedByTeacher.set(
      mj.teacher_id,
      (todaySubmittedByTeacher.get(mj.teacher_id) || 0) + 1
    );
  }

  // Batch load per-student attendances for the returned journals
  const journalIds = journalRows.map((r) => r.id);
  const attByJournal = new Map<string, any[]>();
  if (journalIds.length > 0) {
    const placeholders = journalIds.map(() => '?').join(',');
    const attRows = db
      .prepare(
        `SELECT ja.journal_id, ja.student_id, ja.status, st.full_name, st.gender
         FROM journal_attendances ja
         JOIN students st ON st.id = ja.student_id
         WHERE ja.journal_id IN (${placeholders})
         ORDER BY LOWER(st.full_name) ASC`
      )
      .all(...journalIds) as any[];
    for (const ar of attRows) {
      const list = attByJournal.get(ar.journal_id) || [];
      list.push({
        studentId: ar.student_id,
        studentName: ar.full_name,
        gender: ar.gender === 'P' ? 'P' : 'L',
        status: ar.status,
      });
      attByJournal.set(ar.journal_id, list);
    }
  }

  // Aggregate per-teacher journal stats
  const journalStatsByTeacher = new Map<
    string,
    {
      count: number;
      lastDate: string | null;
      lastCreatedAt: string | null;
      present: number;
      sick: number;
      permit: number;
      absent: number;
    }
  >();

  let overallPresent = 0;
  let overallTotalAtt = 0;

  for (const jr of journalRows) {
    let st = journalStatsByTeacher.get(jr.teacher_id);
    if (!st) {
      st = {
        count: 0,
        lastDate: null,
        lastCreatedAt: null,
        present: 0,
        sick: 0,
        permit: 0,
        absent: 0,
      };
      journalStatsByTeacher.set(jr.teacher_id, st);
    }
    st.count++;
    if (!st.lastDate || jr.journal_date > st.lastDate) {
      st.lastDate = jr.journal_date;
      st.lastCreatedAt = jr.created_at;
    }
    const p = Number(jr.present_count || 0);
    const s = Number(jr.sick_count || 0);
    const i = Number(jr.permit_count || 0);
    const a = Number(jr.absent_count || 0);
    st.present += p;
    st.sick += s;
    st.permit += i;
    st.absent += a;
    overallPresent += p;
    overallTotalAtt += p + s + i + a;
  }

  // Filter teachers: if classId is selected, show teachers assigned to or scheduled/logged for that class; otherwise show all active teachers who teach (or all active teachers with assignments/journals)
  const relevantTeachers = allTeachers.filter((t) => {
    const hasAssign = assignByTeacher.has(t.id);
    const hasSch = weeklyCountByTeacher.has(t.id);
    const hasJ = journalStatsByTeacher.has(t.id);
    if (classId) return hasAssign || hasSch || hasJ;
    return hasAssign || hasSch || hasJ;
  });

  const teacherRecap = relevantTeachers.map((t) => {
    const assign = assignByTeacher.get(t.id);
    const stats = journalStatsByTeacher.get(t.id);
    const present = stats?.present || 0;
    const sick = stats?.sick || 0;
    const permit = stats?.permit || 0;
    const absent = stats?.absent || 0;
    const tot = present + sick + permit + absent;
    const journalCount = stats?.count || 0;
    return {
      teacherId: t.id,
      teacherName: t.full_name,
      position: t.position || 'Guru Mata Pelajaran',
      assignedSubjects: assign ? Array.from(assign.subjects).sort((a, b) => a.localeCompare(b, 'id')) : [],
      assignedClasses: assign ? Array.from(assign.classes).sort((a, b) => a.localeCompare(b, 'id')) : [],
      weeklyScheduleCount: weeklyCountByTeacher.get(t.id) || 0,
      journalCount,
      todayScheduled: todayCountByTeacher.get(t.id) || 0,
      todaySubmitted: todaySubmittedByTeacher.get(t.id) || 0,
      lastSubmittedDate: stats?.lastDate || null,
      lastSubmittedAt: stats?.lastCreatedAt || null,
      totalPresent: present,
      totalSick: sick,
      totalPermit: permit,
      totalAbsent: absent,
      attendanceRate: tot > 0 ? Math.round((present / tot) * 1000) / 10 : null,
      status: journalCount > 0 ? ('SUDAH_INPUT' as const) : ('BELUM_INPUT' as const),
    };
  });

  // Match daily schedules against monitorDateJournals
  const dailyScheduleCheck = todaySchedules.map((sch) => {
    const matched =
      monitorDateJournals.find((j) => j.schedule_id && j.schedule_id === sch.id) ||
      monitorDateJournals.find(
        (j) =>
          j.class_id === sch.class_id &&
          j.subject_id === sch.subject_id &&
          j.teacher_id === sch.teacher_id
      ) ||
      null;
    return {
      scheduleId: sch.id,
      dayOfWeek: Number(sch.day_of_week),
      dayName: DAY_NAMES_ID[Number(sch.day_of_week)] || '',
      periodNumber: Number(sch.period_number),
      startTime: sch.start_time,
      endTime: sch.end_time,
      classId: sch.class_id,
      className: sch.class_name,
      subjectId: sch.subject_id,
      subjectName: sch.subject_name,
      teacherId: sch.teacher_id,
      teacherName: sch.teacher_name,
      room: sch.room || '',
      isFilled: Boolean(matched),
      journal: matched
        ? {
            id: matched.id,
            topic: matched.topic,
            activities: matched.activities || '',
            presentCount: Number(matched.present_count || 0),
            sickCount: Number(matched.sick_count || 0),
            permitCount: Number(matched.permit_count || 0),
            absentCount: Number(matched.absent_count || 0),
            createdAt: matched.created_at,
          }
        : null,
    };
  });

  const teachersSubmittedCount = teacherRecap.filter((t) => t.journalCount > 0).length;
  const todayFilledSlots = dailyScheduleCheck.filter((d) => d.isFilled).length;
  const todayScheduledSlots = dailyScheduleCheck.length;

  const journals = journalRows.map((r) => ({
    id: r.id,
    academicYearId: r.academic_year_id,
    semesterId: r.semester_id,
    journalDate: r.journal_date,
    dayOfWeek: r.day_of_week,
    dayName: DAY_NAMES_ID[r.day_of_week] || '',
    periodLabel: r.period_label,
    classId: r.class_id,
    className: r.class_name,
    subjectId: r.subject_id,
    subjectCode: r.subject_code,
    subjectName: r.subject_name,
    teacherId: r.teacher_id,
    teacherName: r.teacher_name,
    scheduleId: r.schedule_id,
    topic: r.topic,
    activities: r.activities,
    presentCount: r.present_count,
    sickCount: r.sick_count,
    permitCount: r.permit_count,
    absentCount: r.absent_count,
    notes: r.notes,
    createdByUserId: r.created_by_user_id,
    createdAt: r.created_at,
    studentAttendances: attByJournal.get(r.id) || [],
  }));

  res.json({
    academicYearId: yearId,
    semesterId: semId,
    monitorDate,
    monitorDayName,
    filters: { classId, teacherId, dateFrom, dateTo },
    summary: {
      totalTeachersAssigned: teacherRecap.length,
      teachersSubmittedCount,
      teachersNotSubmittedCount: teacherRecap.length - teachersSubmittedCount,
      totalJournals: journals.length,
      todayScheduledSlots,
      todayFilledSlots,
      todayCompliancePct:
        todayScheduledSlots > 0
          ? Math.round((todayFilledSlots / todayScheduledSlots) * 1000) / 10
          : null,
      avgAttendanceRate:
        overallTotalAtt > 0 ? Math.round((overallPresent / overallTotalAtt) * 1000) / 10 : null,
    },
    teacherRecap,
    dailyScheduleCheck,
    journals,
  });
});

app.post('/api/journals', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const body = { ...req.body };
  if (req.user!.role !== 'admin' && req.user!.teacherId && !body.teacherId) {
    body.teacherId = req.user!.teacherId;
  }
  const result = validateAndInsertJournal(body, settings, req.user!);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json({ ok: true, id: result.id });
});

app.delete('/api/journals/:id', requireAuth, (req: AuthedRequest, res) => {
  const { id } = req.params;
  const row = db.prepare(`SELECT * FROM teaching_journals WHERE id = ?`).get(id) as any;
  if (!row) {
    res.status(404).json({ error: 'Jurnal mengajar tidak ditemukan.' });
    return;
  }
  const isOwner = req.user!.teacherId && req.user!.teacherId === row.teacher_id;
  if (req.user!.role !== 'admin' && !isOwner) {
    res.status(403).json({ error: 'Anda tidak memiliki izin menghapus jurnal ini.' });
    return;
  }
  db.prepare(`DELETE FROM teaching_journals WHERE id = ?`).run(id);
  logActivity(db, {
    user: req.user!,
    action: 'HAPUS_JURNAL_MENGAJAR',
    entityType: 'TEACHING_JOURNAL',
    entityId: id,
    detail: `Menghapus jurnal mengajar ${id} (${row.journal_date})`,
  });
  realtime.broadcast('journals:updated', { id }, req.user);
  res.json({ ok: true });
});

// ==================== AUTHENTICATION ====================

app.post('/api/auth/login', (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  if (!username || !password) {
    res.status(400).json({ error: 'Username dan password wajib diisi.' });
    return;
  }

  const row = db
    .prepare(`SELECT * FROM users WHERE LOWER(username) = LOWER(?)`)
    .get(username) as any;

  if (!row || !verifyPassword(password, row.password_hash)) {
    res.status(401).json({ error: 'Username atau password salah.' });
    return;
  }

  if (!row.is_active) {
    res.status(403).json({ error: 'Akun Anda sedang dinonaktifkan. Hubungi administrator.' });
    return;
  }

  const token = generateSessionToken();
  const now = new Date();
  const expires = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  db.prepare(
    `INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`
  ).run(token, row.id, now.toISOString(), expires.toISOString());

  db.prepare(`UPDATE users SET last_login_at = ? WHERE id = ?`).run(now.toISOString(), row.id);

  const user = hydrateAuthUser(db, row.id)!;

  logActivity(db, {
    user: { id: user.id, username: user.username, fullName: user.fullName, role: user.role },
    action: 'LOGIN',
    entityType: 'AUTH',
    entityId: user.id,
    detail: `Login berhasil sebagai ${user.role}`,
  });

  res.json({ token, user });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
  if (req.token) {
    db.prepare(`DELETE FROM sessions WHERE token = ?`).run(req.token);
    realtime.disconnectToken(req.token);
  }
  logActivity(db, {
    user: req.user!,
    action: 'LOGOUT',
    entityType: 'AUTH',
    entityId: req.user!.id,
    detail: 'Pengguna keluar dari sistem',
  });
  res.json({ ok: true });
});

app.post('/api/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');

  if (newPassword.length < 6) {
    res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
    return;
  }

  const row = db
    .prepare(`SELECT password_hash FROM users WHERE id = ?`)
    .get(req.user!.id) as { password_hash: string } | undefined;

  if (!row || !verifyPassword(currentPassword, row.password_hash)) {
    res.status(400).json({ error: 'Password saat ini tidak sesuai.' });
    return;
  }

  if (currentPassword === newPassword) {
    res.status(400).json({ error: 'Password baru harus berbeda dari password sebelumnya.' });
    return;
  }

  db.prepare(`UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?`).run(
    hashPassword(newPassword),
    req.user!.id
  );

  logActivity(db, {
    user: req.user!,
    action: 'GANTI_PASSWORD',
    entityType: 'USER',
    entityId: req.user!.id,
    detail: 'Pengguna memperbarui password akun',
  });

  const updatedUser = hydrateAuthUser(db, req.user!.id);
  res.json({ ok: true, user: updatedUser });
});

// ==================== BOOTSTRAP / REFERENCE DATA ====================

app.get('/api/bootstrap', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const academicYears = (
    db.prepare(`SELECT * FROM academic_years ORDER BY name DESC`).all() as any[]
  ).map((y) => ({
    id: y.id,
    name: y.name,
    isActive: Boolean(y.is_active),
    startDate: y.start_date,
    endDate: y.end_date,
  }));

  const semesters = (
    db.prepare(`SELECT * FROM semesters ORDER BY academic_year_id DESC, name ASC`).all() as any[]
  ).map((s) => ({
    id: s.id,
    academicYearId: s.academic_year_id,
    name: s.name,
    isActive: Boolean(s.is_active),
    gradingStartDate: s.grading_start_date,
    gradingDeadline: s.grading_deadline,
    isGradingOpen: Boolean(s.is_grading_open),
  }));

  const classes = (
    db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM students st WHERE st.class_id = c.id AND st.is_active = 1) AS student_count,
                ha.teacher_id AS homeroom_teacher_id,
                t.full_name AS homeroom_teacher_name
         FROM classes c
         LEFT JOIN homeroom_assignments ha ON ha.class_id = c.id AND ha.academic_year_id = ?
         LEFT JOIN teachers t ON t.id = ha.teacher_id
         ORDER BY c.id ASC`
      )
      .all(settings.activeAcademicYearId) as any[]
  ).map((c) => ({
    id: c.id,
    name: c.name,
    gradeLevel: c.grade_level,
    track: c.track,
    studentCount: c.student_count,
    homeroomTeacherId: c.homeroom_teacher_id || null,
    homeroomTeacherName: c.homeroom_teacher_name || null,
  }));

  const subjectRows = db.prepare(`SELECT * FROM subjects ORDER BY name ASC`).all() as any[];
  const scRows = db.prepare(`SELECT subject_id, class_id FROM subject_classes`).all() as any[];
  const scMap = new Map<string, string[]>();
  for (const r of scRows) {
    if (!scMap.has(r.subject_id)) scMap.set(r.subject_id, []);
    scMap.get(r.subject_id)!.push(r.class_id);
  }
  const subjects = subjectRows.map((s) => ({
    id: s.id,
    code: s.code,
    name: s.name,
    category: s.category,
    isMandatory: Boolean(s.is_mandatory),
    isConfigured: Boolean(s.is_configured) && (scMap.get(s.id)?.length || 0) > 0,
    classIds: scMap.get(s.id) || [],
  }));

  const predicates = getPredicateRules(db);

  res.json({
    user: req.user,
    settings,
    academicYears,
    semesters,
    classes,
    subjects,
    predicates,
  });
});

// ==================== DASHBOARD STATS ====================

app.get('/api/dashboard', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const yearId = String(req.query.academicYearId || settings.activeAcademicYearId);
  const semesterId = String(req.query.semesterId || settings.activeSemesterId);

  const teacherCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM teachers WHERE is_active = 1`).get() as any
  ).c;
  const studentCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM students WHERE is_active = 1`).get() as any
  ).c;
  const classCount = (db.prepare(`SELECT COUNT(*) AS c FROM classes`).get() as any).c;
  const subjectCount = (db.prepare(`SELECT COUNT(*) AS c FROM subjects`).get() as any).c;

  const classes = db.prepare(`SELECT * FROM classes ORDER BY id ASC`).all() as any[];

  let totalExpectedSlots = 0;
  let totalCompletedSlots = 0;
  let totalIncompleteSlots = 0;
  let totalPassingSlots = 0;

  const classSummaries: Array<{
    classId: string;
    className: string;
    homeroomTeacherName: string | null;
    studentCount: number;
    subjectCount: number;
    completionPct: number;
    completeCount: number;
    incompleteCount: number;
    averageScore: number | null;
    passingPct: number;
  }> = [];

  const subjectMapTotals = new Map<
    string,
    { subjectId: string; subjectName: string; complete: number; total: number; sum: number; passing: number }
  >();

  for (const cls of classes) {
    const leger = buildLegerForClass(db, cls.id, semesterId, yearId);
    const stCount = leger.rows.length;
    const subjCount = leger.subjects.length;
    const slots = stCount * subjCount;
    let complete = 0;
    let passing = 0;
    let scoreSum = 0;

    for (const r of leger.rows) {
      for (const subj of leger.subjects) {
        const sc = r.subjectScores[subj.id];
        if (!subjectMapTotals.has(subj.id)) {
          subjectMapTotals.set(subj.id, {
            subjectId: subj.id,
            subjectName: subj.name,
            complete: 0,
            total: 0,
            sum: 0,
            passing: 0,
          });
        }
        const agg = subjectMapTotals.get(subj.id)!;
        agg.total += 1;
        if (sc && sc.finalScore !== null) {
          complete += 1;
          scoreSum += sc.finalScore;
          agg.complete += 1;
          agg.sum += sc.finalScore;
          if (sc.status === 'TUNTAS') {
            passing += 1;
            agg.passing += 1;
          }
        }
      }
    }

    const incomplete = slots - complete;
    totalExpectedSlots += slots;
    totalCompletedSlots += complete;
    totalIncompleteSlots += incomplete;
    totalPassingSlots += passing;

    classSummaries.push({
      classId: cls.id,
      className: cls.name,
      homeroomTeacherName: leger.classRoom.homeroomTeacherName || null,
      studentCount: stCount,
      subjectCount: subjCount,
      completionPct: slots > 0 ? Math.round((complete / slots) * 100) : 0,
      completeCount: complete,
      incompleteCount: incomplete,
      averageScore: complete > 0 ? Math.round((scoreSum / complete) * 100) / 100 : null,
      passingPct: complete > 0 ? Math.round((passing / complete) * 100) : 0,
    });
  }

  // Teacher-specific progress
  const teacherProgress: Array<{
    assignmentId: string;
    classId: string;
    className: string;
    subjectId: string;
    subjectName: string;
    studentCount: number;
    completeCount: number;
    incompleteCount: number;
    completionPct: number;
    status: string;
  }> = [];

  if (req.user!.teacherId) {
    const myAssignments = req.user!.assignments.filter((a) => a.academicYearId === yearId);
    for (const a of myAssignments) {
      const gb = getGradebookData(db, a.subjectId, a.classId, semesterId, yearId);
      const total = gb.rows.length;
      const complete = gb.rows.filter((r) => r.finalScore !== null).length;
      const incomplete = total - complete;
      const pct = total > 0 ? Math.round((complete / total) * 100) : 0;
      teacherProgress.push({
        assignmentId: a.id,
        classId: a.classId,
        className: a.className || '',
        subjectId: a.subjectId,
        subjectName: a.subjectName || '',
        studentCount: total,
        completeCount: complete,
        incompleteCount: incomplete,
        completionPct: pct,
        status:
          total === 0
            ? 'BELUM ADA MURID'
            : complete === total
              ? 'LENGKAP'
              : complete === 0
                ? 'BELUM DIINPUT'
                : 'PROSES PENILAIAN',
      });
    }
  }

  // Homeroom-specific summary (including per-subject averages for Recharts visualization)
  let homeroomSummary = null;
  if (req.user!.homeroomClassId) {
    const leger = buildLegerForClass(db, req.user!.homeroomClassId, semesterId, yearId);
    const totalStudents = leger.rows.length;
    const totalSlots = totalStudents * leger.subjects.length;
    let completeSlots = 0;
    let passingSlots = 0;
    let sumScores = 0;

    const teacherBySubject = new Map<string, string>();
    const taRows = db
      .prepare(
        `SELECT ta.subject_id, t.full_name
         FROM teaching_assignments ta
         JOIN teachers t ON t.id = ta.teacher_id
         WHERE ta.class_id = ? AND ta.academic_year_id = ?`
      )
      .all(req.user!.homeroomClassId, yearId) as Array<{ subject_id: string; full_name: string }>;
    for (const tr of taRows) {
      teacherBySubject.set(tr.subject_id, tr.full_name);
    }

    const subjectAverages = leger.subjects.map((s) => {
      let sSum = 0;
      let sCount = 0;
      let sPass = 0;
      let highest: number | null = null;
      let lowest: number | null = null;
      let kktp = getKktpValue(db, s.id, req.user!.homeroomClassId!, semesterId, yearId);

      for (const r of leger.rows) {
        const sc = r.subjectScores[s.id];
        if (sc) kktp = sc.kktp;
        if (sc && sc.finalScore !== null) {
          completeSlots++;
          sumScores += sc.finalScore;
          sSum += sc.finalScore;
          sCount++;
          if (highest === null || sc.finalScore > highest) highest = sc.finalScore;
          if (lowest === null || sc.finalScore < lowest) lowest = sc.finalScore;
          if (sc.status === 'TUNTAS') {
            passingSlots++;
            sPass++;
          }
        }
      }

      return {
        subjectId: s.id,
        subjectCode: s.code,
        subjectName: s.name,
        teacherName: teacherBySubject.get(s.id) || 'Belum Diatur',
        kktp,
        averageScore: sCount > 0 ? Math.round((sSum / sCount) * 100) / 100 : null,
        highestScore: highest,
        lowestScore: lowest,
        gradedCount: sCount,
        studentCount: totalStudents,
        passingCount: sPass,
        passingPct: sCount > 0 ? Math.round((sPass / sCount) * 100) : 0,
      };
    });

    homeroomSummary = {
      classId: leger.classRoom.id,
      className: leger.classRoom.name,
      studentCount: totalStudents,
      subjectCount: leger.subjects.length,
      completeSlots,
      incompleteSlots: totalSlots - completeSlots,
      completionPct: totalSlots > 0 ? Math.round((completeSlots / totalSlots) * 100) : 0,
      classAverage: completeSlots > 0 ? Math.round((sumScores / completeSlots) * 100) / 100 : null,
      passingPct: completeSlots > 0 ? Math.round((passingSlots / completeSlots) * 100) : 0,
      isRankingFinal: leger.isRankingFinal,
      topThree: leger.rows
        .filter((r) => r.rank !== null && r.rank <= 3)
        .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99)),
      subjectAverages,
    };
  }

  const subjectSummaries = Array.from(subjectMapTotals.values()).map((s) => ({
    subjectId: s.subjectId,
    subjectName: s.subjectName,
    totalSlots: s.total,
    completeSlots: s.complete,
    completionPct: s.total > 0 ? Math.round((s.complete / s.total) * 100) : 0,
    averageScore: s.complete > 0 ? Math.round((s.sum / s.complete) * 100) / 100 : null,
    passingPct: s.complete > 0 ? Math.round((s.passing / s.complete) * 100) : 0,
  }));

  res.json({
    overview: {
      teacherCount,
      studentCount,
      classCount,
      subjectCount,
      totalExpectedSlots,
      totalCompletedSlots,
      totalIncompleteSlots,
      completionPct:
        totalExpectedSlots > 0
          ? Math.round((totalCompletedSlots / totalExpectedSlots) * 100)
          : 0,
      passingPct:
        totalCompletedSlots > 0
          ? Math.round((totalPassingSlots / totalCompletedSlots) * 100)
          : 0,
    },
    classSummaries,
    subjectSummaries,
    teacherProgress,
    homeroomSummary,
  });
});

// ==================== SCHOOL SETTINGS ====================

app.put('/api/settings/school', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const b = req.body || {};
  const current = getSchoolSettings(db);

  // Validate logo URL (allow local path, https, or base64 data:image/)
  const logoUrl = String(b.logoUrl ?? current.logoUrl).trim();
  const safeLogo =
    logoUrl.startsWith('/') ||
    logoUrl.startsWith('https://') ||
    logoUrl.startsWith('data:image/')
      ? logoUrl
      : current.logoUrl;

  db.prepare(
    `UPDATE school_settings SET
      school_name = ?, app_name = ?, address = ?, location = ?,
      principal_name = ?, principal_nip = ?, npsn = ?,
      document_code = ?, document_city = ?, report_date = ?, logo_url = ?
     WHERE id = ?`
  ).run(
    String(b.schoolName ?? current.schoolName).trim(),
    String(b.appName ?? current.appName).trim(),
    String(b.address ?? current.address).trim(),
    String(b.location ?? current.location).trim(),
    String(b.principalName ?? current.principalName).trim(),
    String(b.principalNip ?? current.principalNip).trim(),
    String(b.npsn ?? current.npsn).trim(),
    String(b.documentCode ?? current.documentCode).trim(),
    String(b.documentCity ?? current.documentCity).trim(),
    String(b.reportDate ?? current.reportDate).trim(),
    safeLogo,
    current.id
  );

  logActivity(db, {
    user: req.user!,
    action: 'UBAH_PENGATURAN_SEKOLAH',
    entityType: 'SETTINGS',
    entityId: current.id,
    detail: 'Identitas dan pengaturan dokumen sekolah diperbarui',
  });

  const updated = getSchoolSettings(db);
  realtime.broadcast('bootstrap:updated', { reason: 'settings' }, req.user);
  res.json({ settings: updated });
});

// ==================== ACADEMIC YEARS & SEMESTERS ====================

app.post('/api/academic-years', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const name = String(req.body?.name || '').trim();
  const startDate = String(req.body?.startDate || '').trim();
  const endDate = String(req.body?.endDate || '').trim();
  if (!name) {
    res.status(400).json({ error: 'Nama tahun pelajaran wajib diisi (misal 2026/2027).' });
    return;
  }
  const id = generateId('TA');
  try {
    db.transaction(() => {
      db.prepare(
        `INSERT INTO academic_years (id, name, is_active, start_date, end_date) VALUES (?, ?, 0, ?, ?)`
      ).run(id, name, startDate, endDate);
      db.prepare(
        `INSERT INTO semesters (id, academic_year_id, name, is_active, grading_start_date, grading_deadline, is_grading_open)
         VALUES (?, ?, 'Ganjil', 0, ?, '', 1)`
      ).run(generateId('SEM'), id, startDate);
      db.prepare(
        `INSERT INTO semesters (id, academic_year_id, name, is_active, grading_start_date, grading_deadline, is_grading_open)
         VALUES (?, ?, 'Genap', 0, '', ?, 1)`
      ).run(generateId('SEM'), id, endDate);
    })();
    logActivity(db, {
      user: req.user!,
      action: 'TAMBAH_TAHUN_PELAJARAN',
      entityType: 'TAHUN_PELAJARAN',
      entityId: id,
      detail: `Menambahkan tahun pelajaran ${name}`,
    });
    res.json({ ok: true, id });
  } catch (err: any) {
    res.status(400).json({ error: 'Tahun pelajaran tersebut sudah ada.' });
  }
});

app.put('/api/academic-years/:id/activate', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const { id } = req.params;
  const year = db.prepare(`SELECT * FROM academic_years WHERE id = ?`).get(id) as any;
  if (!year) {
    res.status(404).json({ error: 'Tahun pelajaran tidak ditemukan.' });
    return;
  }
  const firstSem = db
    .prepare(`SELECT id FROM semesters WHERE academic_year_id = ? ORDER BY name ASC LIMIT 1`)
    .get(id) as { id: string } | undefined;

  db.transaction(() => {
    db.prepare(`UPDATE academic_years SET is_active = 0`).run();
    db.prepare(`UPDATE academic_years SET is_active = 1 WHERE id = ?`).run(id);
    if (firstSem) {
      db.prepare(`UPDATE semesters SET is_active = 0`).run();
      db.prepare(`UPDATE semesters SET is_active = 1 WHERE id = ?`).run(firstSem.id);
      db.prepare(
        `UPDATE school_settings SET active_academic_year_id = ?, active_semester_id = ?`
      ).run(id, firstSem.id);
    } else {
      db.prepare(`UPDATE school_settings SET active_academic_year_id = ?`).run(id);
    }
  })();

  logActivity(db, {
    user: req.user!,
    action: 'AKTIFKAN_TAHUN_PELAJARAN',
    entityType: 'TAHUN_PELAJARAN',
    entityId: id,
    detail: `Mengaktifkan tahun pelajaran ${year.name}`,
  });

  res.json({ ok: true });
});

app.put('/api/semesters/:id', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const { id } = req.params;
  const sem = db.prepare(`SELECT * FROM semesters WHERE id = ?`).get(id) as any;
  if (!sem) {
    res.status(404).json({ error: 'Semester tidak ditemukan.' });
    return;
  }
  const gradingStartDate = String(req.body?.gradingStartDate ?? sem.grading_start_date);
  const gradingDeadline = String(req.body?.gradingDeadline ?? sem.grading_deadline);
  const isGradingOpen =
    req.body?.isGradingOpen !== undefined ? (req.body.isGradingOpen ? 1 : 0) : sem.is_grading_open;
  const activate = Boolean(req.body?.activate);

  db.transaction(() => {
    db.prepare(
      `UPDATE semesters SET grading_start_date = ?, grading_deadline = ?, is_grading_open = ? WHERE id = ?`
    ).run(gradingStartDate, gradingDeadline, isGradingOpen, id);

    if (activate) {
      db.prepare(`UPDATE academic_years SET is_active = 0`).run();
      db.prepare(`UPDATE academic_years SET is_active = 1 WHERE id = ?`).run(sem.academic_year_id);
      db.prepare(`UPDATE semesters SET is_active = 0`).run();
      db.prepare(`UPDATE semesters SET is_active = 1 WHERE id = ?`).run(id);
      db.prepare(
        `UPDATE school_settings SET active_academic_year_id = ?, active_semester_id = ?`
      ).run(sem.academic_year_id, id);
    }
  })();

  const lockChanged = isGradingOpen !== sem.is_grading_open;
  logActivity(db, {
    user: req.user!,
    action: lockChanged ? (isGradingOpen ? 'BUKA_PENILAIAN' : 'KUNCI_PENILAIAN') : 'UBAH_SEMESTER',
    entityType: 'SEMESTER',
    entityId: id,
    detail: `Semester ${sem.name}: status penilaian ${isGradingOpen ? 'DIBUKA' : 'DITUTUP'}`,
    oldValue: sem.is_grading_open ? 'BUKA' : 'TUTUP',
    newValue: isGradingOpen ? 'BUKA' : 'TUTUP',
  });

  realtime.broadcast(
    'semester:updated',
    { semesterId: id, isGradingOpen: Boolean(isGradingOpen), activated: activate },
    req.user
  );
  res.json({ ok: true });
});

// ==================== TEACHERS ====================

app.get('/api/teachers', requireAuth, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT t.*, u.id AS user_id, u.username
       FROM teachers t
       LEFT JOIN users u ON u.teacher_id = t.id
       ORDER BY LOWER(t.full_name) ASC`
    )
    .all() as any[];

  res.json({
    teachers: rows.map((t) => ({
      id: t.id,
      fullName: t.full_name,
      nip: t.nip,
      position: t.position,
      notes: t.notes,
      isActive: Boolean(t.is_active),
      userId: t.user_id || null,
      username: t.username || null,
    })),
  });
});

app.post('/api/teachers', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const fullName = String(req.body?.fullName || '').trim();
  const nip = String(req.body?.nip || '').trim();
  const position = String(req.body?.position || 'Guru Mata Pelajaran').trim();
  const notes = String(req.body?.notes || '').trim();
  if (!fullName) {
    res.status(400).json({ error: 'Nama lengkap guru wajib diisi.' });
    return;
  }
  const id = generateId('GURU');
  db.prepare(
    `INSERT INTO teachers (id, full_name, nip, position, notes, is_active) VALUES (?, ?, ?, ?, ?, 1)`
  ).run(id, fullName, nip, position, notes);

  logActivity(db, {
    user: req.user!,
    action: 'TAMBAH_GURU',
    entityType: 'GURU',
    entityId: id,
    detail: `Menambahkan guru: ${fullName}`,
  });

  realtime.broadcast('teachers:updated', { teacherId: id }, req.user);
  res.json({ ok: true, id });
});

app.post('/api/teachers/import', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  let added = 0;
  const insert = db.prepare(
    `INSERT INTO teachers (id, full_name, nip, position, notes, is_active) VALUES (?, ?, ?, ?, ?, 1)`
  );
  const exists = db.prepare(`SELECT 1 FROM teachers WHERE LOWER(full_name) = LOWER(?)`);
  db.transaction(() => {
    for (const item of items) {
      const fullName = String(item.fullName || '').trim();
      if (!fullName || exists.get(fullName)) continue;
      insert.run(
        generateId('GURU'),
        fullName,
        String(item.nip || '').trim(),
        String(item.position || 'Guru Mata Pelajaran').trim(),
        String(item.notes || '').trim()
      );
      added++;
    }
  })();

  logActivity(db, {
    user: req.user!,
    action: 'IMPOR_GURU',
    entityType: 'GURU',
    detail: `Mengimpor ${added} data guru dari Excel`,
  });

  realtime.broadcast('teachers:updated', { added }, req.user);
  res.json({ ok: true, added });
});

app.put('/api/teachers/:id', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const { id } = req.params;
  const cur = db.prepare(`SELECT * FROM teachers WHERE id = ?`).get(id) as any;
  if (!cur) {
    res.status(404).json({ error: 'Data guru tidak ditemukan.' });
    return;
  }
  const fullName = String(req.body?.fullName ?? cur.full_name).trim();
  const nip = String(req.body?.nip ?? cur.nip).trim();
  const position = String(req.body?.position ?? cur.position).trim();
  const notes = String(req.body?.notes ?? cur.notes).trim();
  const isActive =
    req.body?.isActive !== undefined ? (req.body.isActive ? 1 : 0) : cur.is_active;

  db.transaction(() => {
    db.prepare(
      `UPDATE teachers SET full_name = ?, nip = ?, position = ?, notes = ?, is_active = ? WHERE id = ?`
    ).run(fullName, nip, position, notes, isActive, id);
    // Sync linked user full name and active status
    db.prepare(`UPDATE users SET full_name = ?, is_active = ? WHERE teacher_id = ?`).run(
      fullName,
      isActive,
      id
    );
  })();

  logActivity(db, {
    user: req.user!,
    action: 'UBAH_GURU',
    entityType: 'GURU',
    entityId: id,
    detail: `Memperbarui data guru: ${fullName} (${isActive ? 'Aktif' : 'Nonaktif'})`,
  });

  realtime.broadcast('teachers:updated', { teacherId: id }, req.user);
  res.json({ ok: true });
});

// ==================== STUDENTS ====================

app.get('/api/students', requireAuth, (req: AuthedRequest, res) => {
  const classId = req.query.classId ? String(req.query.classId) : null;
  const settings = getSchoolSettings(db);

  let sql = `SELECT s.*, c.name AS class_name
             FROM students s
             JOIN classes c ON c.id = s.class_id
             WHERE 1=1`;
  const params: any[] = [];

  if (classId) {
    sql += ` AND s.class_id = ?`;
    params.push(classId);
  }

  // Scope teacher/wali_kelas strictly to classes they teach or homeroom
  if (req.user!.role === 'guru' || req.user!.role === 'wali_kelas') {
    const allowedClassIds = new Set<string>();
    if (req.user!.homeroomClassId) allowedClassIds.add(req.user!.homeroomClassId);
    for (const a of req.user!.assignments) {
      if (a.academicYearId === settings.activeAcademicYearId) allowedClassIds.add(a.classId);
    }
    if (allowedClassIds.size === 0) {
      res.json({ students: [] });
      return;
    }
    const placeholders = Array.from(allowedClassIds).map(() => '?').join(',');
    sql += ` AND s.class_id IN (${placeholders})`;
    params.push(...Array.from(allowedClassIds));
  }

  sql += ` ORDER BY LOWER(s.full_name) ASC, c.id ASC`;
  const rows = db.prepare(sql).all(...params) as any[];

  res.json({
    students: rows.map((s) => ({
      id: s.id,
      nis: s.nis,
      nisn: s.nisn,
      fullName: s.full_name,
      gender: s.gender,
      classId: s.class_id,
      className: s.class_name,
      isActive: Boolean(s.is_active),
    })),
  });
});

app.post('/api/students', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const fullName = String(req.body?.fullName || '').trim();
  const nis = String(req.body?.nis || '').trim();
  const nisn = String(req.body?.nisn || '').trim();
  const gender = req.body?.gender === 'P' ? 'P' : 'L';
  const classId = String(req.body?.classId || '').trim();

  if (!fullName || !classId) {
    res.status(400).json({ error: 'Nama murid dan kelas wajib diisi.' });
    return;
  }

  const id = generateId('MRD');
  db.prepare(
    `INSERT INTO students (id, nis, nisn, full_name, gender, class_id, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)`
  ).run(id, nis, nisn, fullName, gender, classId);

  logActivity(db, {
    user: req.user!,
    action: 'TAMBAH_MURID',
    entityType: 'MURID',
    entityId: id,
    detail: `Menambahkan murid ${fullName} pada kelas ${classId}`,
  });

  realtime.broadcast('students:updated', { studentId: id, classId }, req.user);
  res.json({ ok: true, id });
});

app.post('/api/students/import', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  const classes = db.prepare(`SELECT id, name FROM classes`).all() as Array<{ id: string; name: string }>;
  const classByName = new Map(classes.map((c) => [c.name.toUpperCase().replace(/\s+/g, ''), c.id]));
  const classById = new Set(classes.map((c) => c.id));

  let added = 0;
  const errors: string[] = [];

  const insert = db.prepare(
    `INSERT INTO students (id, nis, nisn, full_name, gender, class_id, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)`
  );
  const checkDup = db.prepare(
    `SELECT 1 FROM students WHERE LOWER(full_name) = LOWER(?) AND class_id = ?`
  );

  db.transaction(() => {
    items.forEach((item: any, idx: number) => {
      const fullName = String(item.fullName || '').trim();
      const rawClass = String(item.classId || item.className || '').trim();
      const classId = classById.has(rawClass)
        ? rawClass
        : classByName.get(rawClass.toUpperCase().replace(/\s+/g, ''));

      if (!fullName) {
        errors.push(`Baris ${idx + 1}: Nama murid kosong.`);
        return;
      }
      if (!classId) {
        errors.push(`Baris ${idx + 1}: Kelas "${rawClass}" tidak ditemukan.`);
        return;
      }
      if (checkDup.get(fullName, classId)) {
        errors.push(`Baris ${idx + 1}: Murid "${fullName}" sudah terdaftar di kelas tersebut.`);
        return;
      }
      const g = String(item.gender || 'L').trim().toUpperCase().startsWith('P') ? 'P' : 'L';
      insert.run(
        generateId('MRD'),
        String(item.nis || '').trim(),
        String(item.nisn || '').trim(),
        fullName,
        g,
        classId
      );
      added++;
    });
  })();

  logActivity(db, {
    user: req.user!,
    action: 'IMPOR_MURID',
    entityType: 'MURID',
    detail: `Mengimpor ${added} data murid (${errors.length} dilewati)`,
  });

  realtime.broadcast('students:updated', { added }, req.user);
  res.json({ ok: true, added, errors });
});

app.put('/api/students/:id', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const { id } = req.params;
  const cur = db.prepare(`SELECT * FROM students WHERE id = ?`).get(id) as any;
  if (!cur) {
    res.status(404).json({ error: 'Data murid tidak ditemukan.' });
    return;
  }
  const fullName = String(req.body?.fullName ?? cur.full_name).trim();
  const nis = String(req.body?.nis ?? cur.nis).trim();
  const nisn = String(req.body?.nisn ?? cur.nisn).trim();
  const gender = req.body?.gender === 'P' ? 'P' : req.body?.gender === 'L' ? 'L' : cur.gender;
  const classId = String(req.body?.classId ?? cur.class_id).trim();
  const isActive =
    req.body?.isActive !== undefined ? (req.body.isActive ? 1 : 0) : cur.is_active;

  db.prepare(
    `UPDATE students SET nis = ?, nisn = ?, full_name = ?, gender = ?, class_id = ?, is_active = ? WHERE id = ?`
  ).run(nis, nisn, fullName, gender, classId, isActive, id);

  logActivity(db, {
    user: req.user!,
    action: 'UBAH_MURID',
    entityType: 'MURID',
    entityId: id,
    detail: `Memperbarui data murid ${fullName}`,
  });

  realtime.broadcast('students:updated', { studentId: id, classId }, req.user);
  res.json({ ok: true });
});

app.delete('/api/students/:id', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const { id } = req.params;
  const cur = db.prepare(`SELECT full_name, class_id FROM students WHERE id = ?`).get(id) as any;
  if (!cur) {
    res.status(404).json({ error: 'Data murid tidak ditemukan.' });
    return;
  }
  db.prepare(`DELETE FROM students WHERE id = ?`).run(id);
  logActivity(db, {
    user: req.user!,
    action: 'HAPUS_MURID',
    entityType: 'MURID',
    entityId: id,
    detail: `Menghapus data murid ${cur.full_name}`,
  });
  realtime.broadcast('students:updated', { studentId: id, classId: cur.class_id }, req.user);
  res.json({ ok: true });
});

// ==================== CLASSES ====================

app.post('/api/classes', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const name = String(req.body?.name || '').trim();
  const gradeLevel = ['X', 'XI', 'XII'].includes(req.body?.gradeLevel) ? req.body.gradeLevel : 'X';
  const track = String(req.body?.track || 'Umum').trim();
  if (!name) {
    res.status(400).json({ error: 'Nama kelas wajib diisi.' });
    return;
  }
  const id = generateId('KLS');
  try {
    db.prepare(`INSERT INTO classes (id, name, grade_level, track) VALUES (?, ?, ?, ?)`).run(
      id,
      name,
      gradeLevel,
      track
    );
    logActivity(db, {
      user: req.user!,
      action: 'TAMBAH_KELAS',
      entityType: 'KELAS',
      entityId: id,
      detail: `Menambahkan kelas ${name}`,
    });
    res.json({ ok: true, id });
  } catch {
    res.status(400).json({ error: 'Nama kelas sudah digunakan.' });
  }
});

app.put('/api/classes/:id', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const { id } = req.params;
  const cur = db.prepare(`SELECT * FROM classes WHERE id = ?`).get(id) as any;
  if (!cur) {
    res.status(404).json({ error: 'Kelas tidak ditemukan.' });
    return;
  }
  const name = String(req.body?.name ?? cur.name).trim();
  const gradeLevel = ['X', 'XI', 'XII'].includes(req.body?.gradeLevel)
    ? req.body.gradeLevel
    : cur.grade_level;
  const track = String(req.body?.track ?? cur.track).trim();
  db.prepare(`UPDATE classes SET name = ?, grade_level = ?, track = ? WHERE id = ?`).run(
    name,
    gradeLevel,
    track,
    id
  );
  res.json({ ok: true });
});

// ==================== SUBJECTS & CLASS MAPPING ====================

app.post('/api/subjects', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const code = String(req.body?.code || '').trim().toUpperCase();
  const name = String(req.body?.name || '').trim();
  const category = String(req.body?.category || 'Umum').trim();
  const isMandatory = req.body?.isMandatory !== false ? 1 : 0;
  const classIds: string[] = Array.isArray(req.body?.classIds) ? req.body.classIds : [];
  if (!code || !name) {
    res.status(400).json({ error: 'Kode dan nama mata pelajaran wajib diisi.' });
    return;
  }
  const id = generateId('MP');
  try {
    db.transaction(() => {
      db.prepare(
        `INSERT INTO subjects (id, code, name, category, is_mandatory, is_configured) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(id, code, name, category, isMandatory, classIds.length > 0 ? 1 : 0);
      const ins = db.prepare(
        `INSERT INTO subject_classes (id, subject_id, class_id) VALUES (?, ?, ?)`
      );
      for (const cid of classIds) {
        ins.run(generateId('SC'), id, cid);
      }
    })();
    logActivity(db, {
      user: req.user!,
      action: 'TAMBAH_MAPEL',
      entityType: 'MATA_PELAJARAN',
      entityId: id,
      detail: `Menambahkan mata pelajaran ${name}`,
    });
    res.json({ ok: true, id });
  } catch {
    res.status(400).json({ error: 'Kode atau nama mata pelajaran sudah terdaftar.' });
  }
});

app.post('/api/subjects/import', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  let added = 0;
  const ins = db.prepare(
    `INSERT OR IGNORE INTO subjects (id, code, name, category, is_mandatory, is_configured) VALUES (?, ?, ?, ?, 1, 0)`
  );
  db.transaction(() => {
    for (const item of items) {
      const code = String(item.code || '').trim().toUpperCase();
      const name = String(item.name || '').trim();
      if (!code || !name) continue;
      const r = ins.run(generateId('MP'), code, name, String(item.category || 'Umum').trim());
      if (r.changes > 0) added++;
    }
  })();
  res.json({ ok: true, added });
});

app.put('/api/subjects/:id', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const { id } = req.params;
  const cur = db.prepare(`SELECT * FROM subjects WHERE id = ?`).get(id) as any;
  if (!cur) {
    res.status(404).json({ error: 'Mata pelajaran tidak ditemukan.' });
    return;
  }
  const code = String(req.body?.code ?? cur.code).trim().toUpperCase();
  const name = String(req.body?.name ?? cur.name).trim();
  const category = String(req.body?.category ?? cur.category).trim();
  const isMandatory =
    req.body?.isMandatory !== undefined ? (req.body.isMandatory ? 1 : 0) : cur.is_mandatory;
  const classIds: string[] | undefined = Array.isArray(req.body?.classIds)
    ? req.body.classIds
    : undefined;

  db.transaction(() => {
    db.prepare(
      `UPDATE subjects SET code = ?, name = ?, category = ?, is_mandatory = ?, is_configured = ? WHERE id = ?`
    ).run(
      code,
      name,
      category,
      isMandatory,
      classIds ? (classIds.length > 0 ? 1 : 0) : cur.is_configured,
      id
    );
    if (classIds) {
      db.prepare(`DELETE FROM subject_classes WHERE subject_id = ?`).run(id);
      const ins = db.prepare(
        `INSERT INTO subject_classes (id, subject_id, class_id) VALUES (?, ?, ?)`
      );
      for (const cid of classIds) {
        ins.run(generateId('SC'), id, cid);
      }
    }
  })();

  logActivity(db, {
    user: req.user!,
    action: 'UBAH_MAPEL',
    entityType: 'MATA_PELAJARAN',
    entityId: id,
    detail: `Memperbarui mata pelajaran ${name} (${classIds ? `${classIds.length} kelas` : 'info'})`,
  });

  res.json({ ok: true });
});

// ==================== TEACHING ASSIGNMENTS & HOMEROOM ====================

app.get('/api/assignments', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const yearId = String(req.query.academicYearId || settings.activeAcademicYearId);

  const teaching = (
    db
      .prepare(
        `SELECT ta.id, ta.teacher_id, t.full_name AS teacher_name,
                ta.subject_id, s.name AS subject_name,
                ta.class_id, c.name AS class_name, ta.academic_year_id
         FROM teaching_assignments ta
         JOIN teachers t ON t.id = ta.teacher_id
         JOIN subjects s ON s.id = ta.subject_id
         JOIN classes c ON c.id = ta.class_id
         WHERE ta.academic_year_id = ?
         ORDER BY c.id ASC, s.name ASC`
      )
      .all(yearId) as any[]
  ).map((a) => ({
    id: a.id,
    teacherId: a.teacher_id,
    teacherName: a.teacher_name,
    subjectId: a.subject_id,
    subjectName: a.subject_name,
    classId: a.class_id,
    className: a.class_name,
    academicYearId: a.academic_year_id,
  }));

  const homerooms = (
    db
      .prepare(
        `SELECT ha.id, ha.teacher_id, t.full_name AS teacher_name,
                ha.class_id, c.name AS class_name, ha.academic_year_id
         FROM homeroom_assignments ha
         JOIN teachers t ON t.id = ha.teacher_id
         JOIN classes c ON c.id = ha.class_id
         WHERE ha.academic_year_id = ?
         ORDER BY c.id ASC`
      )
      .all(yearId) as any[]
  ).map((h) => ({
    id: h.id,
    teacherId: h.teacher_id,
    teacherName: h.teacher_name,
    classId: h.class_id,
    className: h.class_name,
    academicYearId: h.academic_year_id,
  }));

  res.json({ teaching, homerooms });
});

app.post('/api/assignments', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const teacherId = String(req.body?.teacherId || '').trim();
  const subjectId = String(req.body?.subjectId || '').trim();
  const classIds: string[] = Array.isArray(req.body?.classIds)
    ? req.body.classIds
    : req.body?.classId
      ? [String(req.body.classId)]
      : [];
  const academicYearId = String(req.body?.academicYearId || settings.activeAcademicYearId);

  if (!teacherId || !subjectId || classIds.length === 0) {
    res.status(400).json({ error: 'Guru, mata pelajaran, dan minimal satu kelas wajib dipilih.' });
    return;
  }

  let added = 0;
  db.transaction(() => {
    const ins = db.prepare(
      `INSERT OR IGNORE INTO teaching_assignments (id, teacher_id, subject_id, class_id, academic_year_id)
       VALUES (?, ?, ?, ?, ?)`
    );
    const insSc = db.prepare(
      `INSERT OR IGNORE INTO subject_classes (id, subject_id, class_id) VALUES (?, ?, ?)`
    );
    for (const cid of classIds) {
      const r = ins.run(generateId('TA'), teacherId, subjectId, cid, academicYearId);
      if (r.changes > 0) added++;
      // Also ensure subject is mapped to that class & marked configured
      insSc.run(generateId('SC'), subjectId, cid);
    }
    db.prepare(`UPDATE subjects SET is_configured = 1 WHERE id = ?`).run(subjectId);
  })();

  logActivity(db, {
    user: req.user!,
    action: 'ATUR_PEMBAGIAN_TUGAS',
    entityType: 'PEMBAGIAN_TUGAS',
    detail: `Menugaskan guru ${teacherId} untuk mapel ${subjectId} pada ${classIds.length} kelas`,
  });

  res.json({ ok: true, added });
});

app.delete('/api/assignments/:id', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  db.prepare(`DELETE FROM teaching_assignments WHERE id = ?`).run(req.params.id);
  logActivity(db, {
    user: req.user!,
    action: 'HAPUS_PEMBAGIAN_TUGAS',
    entityType: 'PEMBAGIAN_TUGAS',
    entityId: req.params.id,
    detail: `Menghapus penugasan guru ${req.params.id}`,
  });
  res.json({ ok: true });
});

app.put('/api/homerooms', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const classId = String(req.body?.classId || '').trim();
  const teacherId = req.body?.teacherId ? String(req.body.teacherId).trim() : null;
  const academicYearId = String(req.body?.academicYearId || settings.activeAcademicYearId);

  if (!classId) {
    res.status(400).json({ error: 'Kelas wajib dipilih.' });
    return;
  }

  db.transaction(() => {
    db.prepare(`DELETE FROM homeroom_assignments WHERE class_id = ? AND academic_year_id = ?`).run(
      classId,
      academicYearId
    );
    if (teacherId) {
      db.prepare(
        `INSERT INTO homeroom_assignments (id, teacher_id, class_id, academic_year_id) VALUES (?, ?, ?, ?)`
      ).run(generateId('HR'), teacherId, classId, academicYearId);
    }
  })();

  logActivity(db, {
    user: req.user!,
    action: 'ATUR_WALI_KELAS',
    entityType: 'WALI_KELAS',
    entityId: classId,
    detail: teacherId
      ? `Menetapkan guru ${teacherId} sebagai wali kelas ${classId}`
      : `Mengosongkan wali kelas ${classId}`,
  });

  realtime.broadcast('bootstrap:updated', { reason: 'homeroom', classId }, req.user);
  res.json({ ok: true });
});

// ==================== USER ACCOUNTS & AUTO-GENERATION ====================

app.get('/api/users', requireAuth, requireRoles('admin'), (_req, res) => {
  const settings = getSchoolSettings(db);
  const users = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.role, u.teacher_id, u.is_active,
              u.must_change_password, u.created_at, u.last_login_at,
              t.position
       FROM users u
       LEFT JOIN teachers t ON t.id = u.teacher_id
       ORDER BY CASE u.role WHEN 'admin' THEN 1 WHEN 'kepala_sekolah' THEN 2 WHEN 'wali_kelas' THEN 3 ELSE 4 END, LOWER(u.full_name) ASC`
    )
    .all() as any[];

  const assignStmt = db.prepare(
    `SELECT DISTINCT s.name AS subject_name, c.name AS class_name
     FROM teaching_assignments ta
     JOIN subjects s ON s.id = ta.subject_id
     JOIN classes c ON c.id = ta.class_id
     WHERE ta.teacher_id = ? AND ta.academic_year_id = ?`
  );
  const hrStmt = db.prepare(
    `SELECT ha.class_id, c.name AS class_name
     FROM homeroom_assignments ha
     JOIN classes c ON c.id = ha.class_id
     WHERE ha.teacher_id = ? AND ha.academic_year_id = ? LIMIT 1`
  );

  res.json({
    users: users.map((u) => {
      let subjects: string[] = [];
      let classes: string[] = [];
      let homeroomClassId: string | null = null;
      let homeroomClassName: string | null = null;
      if (u.teacher_id) {
        const rows = assignStmt.all(u.teacher_id, settings.activeAcademicYearId) as any[];
        subjects = Array.from(new Set(rows.map((r) => r.subject_name)));
        classes = Array.from(new Set(rows.map((r) => r.class_name)));
        const hr = hrStmt.get(u.teacher_id, settings.activeAcademicYearId) as any;
        if (hr) {
          homeroomClassId = hr.class_id;
          homeroomClassName = hr.class_name;
        }
      }
      return {
        id: u.id,
        username: u.username,
        fullName: u.full_name,
        role: u.role,
        teacherId: u.teacher_id,
        isActive: Boolean(u.is_active),
        mustChangePassword: Boolean(u.must_change_password),
        createdAt: u.created_at,
        lastLoginAt: u.last_login_at,
        position: u.position || (u.role === 'admin' ? 'Administrator' : u.role),
        subjects,
        classes,
        homeroomClassId,
        homeroomClassName,
      };
    }),
  });
});

app.post('/api/users', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const fullName = String(req.body?.fullName || '').trim();
  const role: UserRole = ['admin', 'kepala_sekolah', 'guru', 'wali_kelas'].includes(req.body?.role)
    ? req.body.role
    : 'guru';
  const teacherId = req.body?.teacherId ? String(req.body.teacherId).trim() : null;
  const plainPassword = String(req.body?.password || '').trim() || generateInitialPassword();

  if (!username || !fullName) {
    res.status(400).json({ error: 'Username dan nama lengkap wajib diisi.' });
    return;
  }

  const id = generateId('USR');
  try {
    db.prepare(
      `INSERT INTO users (id, username, password_hash, full_name, role, teacher_id, is_active, must_change_password, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?)`
    ).run(id, username, hashPassword(plainPassword), fullName, role, teacherId, new Date().toISOString());

    logActivity(db, {
      user: req.user!,
      action: 'TAMBAH_AKUN',
      entityType: 'USER',
      entityId: id,
      detail: `Membuat akun ${username} (${role}) untuk ${fullName}`,
    });

    res.json({ ok: true, id, username, initialPassword: plainPassword });
  } catch {
    res.status(400).json({ error: 'Username sudah digunakan.' });
  }
});

app.post('/api/users/auto-generate', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const existing = new Set(
    (db.prepare(`SELECT username FROM users`).all() as Array<{ username: string }>).map((u) =>
      u.username.toLowerCase()
    )
  );
  const teachersWithoutAccounts = db
    .prepare(
      `SELECT t.* FROM teachers t
       LEFT JOIN users u ON u.teacher_id = t.id
       WHERE u.id IS NULL AND t.is_active = 1
       ORDER BY LOWER(t.full_name) ASC`
    )
    .all() as any[];

  const hrIds = new Set(
    (
      db
        .prepare(`SELECT teacher_id FROM homeroom_assignments WHERE academic_year_id = ?`)
        .all(settings.activeAcademicYearId) as Array<{ teacher_id: string }>
    ).map((h) => h.teacher_id)
  );

  const generated: Array<{
    fullName: string;
    username: string;
    initialPassword: string;
    role: UserRole;
    position: string;
  }> = [];

  const insert = db.prepare(
    `INSERT INTO users (id, username, password_hash, full_name, role, teacher_id, is_active, must_change_password, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?)`
  );

  db.transaction(() => {
    for (const t of teachersWithoutAccounts) {
      const username = generateUsername(t.full_name, existing);
      const initialPassword = generateInitialPassword();
      const role: UserRole =
        t.position.toLowerCase().includes('kepala sekolah')
          ? 'kepala_sekolah'
          : hrIds.has(t.id)
            ? 'wali_kelas'
            : 'guru';

      insert.run(
        generateId('USR'),
        username,
        hashPassword(initialPassword),
        t.full_name,
        role,
        t.id,
        new Date().toISOString()
      );
      generated.push({
        fullName: t.full_name,
        username,
        initialPassword,
        role,
        position: t.position,
      });
    }
  })();

  logActivity(db, {
    user: req.user!,
    action: 'GENERATE_AKUN_OTOMATIS',
    entityType: 'USER',
    detail: `Membuat ${generated.length} akun guru acak otomatis`,
  });

  res.json({ ok: true, generated });
});

app.post('/api/users/randomize-teacher-passwords', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const teacherUsers = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.role, t.position
       FROM users u
       LEFT JOIN teachers t ON t.id = u.teacher_id
       WHERE u.role != 'admin' AND u.is_active = 1
       ORDER BY LOWER(u.full_name) ASC`
    )
    .all() as any[];

  const updatePwd = db.prepare(
    `UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?`
  );
  const clearSessions = db.prepare(`DELETE FROM sessions WHERE user_id = ?`);

  const generated: Array<{
    fullName: string;
    username: string;
    initialPassword: string;
    role: UserRole;
    position: string;
  }> = [];

  db.transaction(() => {
    for (const u of teacherUsers) {
      const newPassword = generateInitialPassword();
      updatePwd.run(hashPassword(newPassword), u.id);
      clearSessions.run(u.id);
      generated.push({
        fullName: u.full_name,
        username: u.username,
        initialPassword: newPassword,
        role: u.role,
        position: u.position || u.role,
      });
    }
  })();

  logActivity(db, {
    user: req.user!,
    action: 'ACAK_SANDI_GURU',
    entityType: 'USER',
    detail: `Mengacak ulang sandi untuk ${generated.length} akun guru`,
  });

  res.json({ ok: true, generated });
});

app.put('/api/users/:id', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const { id } = req.params;
  const cur = db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as any;
  if (!cur) {
    res.status(404).json({ error: 'Akun tidak ditemukan.' });
    return;
  }
  const fullName = String(req.body?.fullName ?? cur.full_name).trim();
  const role: UserRole = ['admin', 'kepala_sekolah', 'guru', 'wali_kelas'].includes(req.body?.role)
    ? req.body.role
    : cur.role;
  const isActive =
    req.body?.isActive !== undefined ? (req.body.isActive ? 1 : 0) : cur.is_active;

  if (cur.id === req.user!.id && !isActive) {
    res.status(400).json({ error: 'Anda tidak dapat menonaktifkan akun Anda sendiri.' });
    return;
  }

  db.prepare(`UPDATE users SET full_name = ?, role = ?, is_active = ? WHERE id = ?`).run(
    fullName,
    role,
    isActive,
    id
  );

  if (!isActive) {
    db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(id);
  }

  logActivity(db, {
    user: req.user!,
    action: 'UBAH_AKUN',
    entityType: 'USER',
    entityId: id,
    detail: `Memperbarui akun ${cur.username} (${role}, ${isActive ? 'Aktif' : 'Nonaktif'})`,
  });

  res.json({ ok: true });
});

app.post('/api/users/:id/reset-password', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const { id } = req.params;
  const cur = db.prepare(`SELECT username, full_name FROM users WHERE id = ?`).get(id) as any;
  if (!cur) {
    res.status(404).json({ error: 'Akun tidak ditemukan.' });
    return;
  }
  const newPassword = String(req.body?.newPassword || '').trim() || generateInitialPassword();
  db.prepare(`UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?`).run(
    hashPassword(newPassword),
    id
  );
  db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(id);

  logActivity(db, {
    user: req.user!,
    action: 'RESET_PASSWORD',
    entityType: 'USER',
    entityId: id,
    detail: `Mereset password akun ${cur.username} (${cur.full_name})`,
  });

  res.json({ ok: true, username: cur.username, newPassword });
});

// ==================== KKTP & PREDICATES ====================

app.get('/api/kktp', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const yearId = String(req.query.academicYearId || settings.activeAcademicYearId);
  const semesterId = String(req.query.semesterId || settings.activeSemesterId);

  const rows = db
    .prepare(
      `SELECT k.*, s.name AS subject_name, c.name AS class_name
       FROM kktp_settings k
       JOIN subjects s ON s.id = k.subject_id
       JOIN classes c ON c.id = k.class_id
       WHERE k.semester_id = ? AND k.academic_year_id = ?
       ORDER BY c.id, s.name`
    )
    .all(semesterId, yearId) as any[];

  res.json({
    kktpList: rows.map((r) => ({
      id: r.id,
      subjectId: r.subject_id,
      subjectName: r.subject_name,
      classId: r.class_id,
      className: r.class_name,
      semesterId: r.semester_id,
      academicYearId: r.academic_year_id,
      kktpValue: r.kktp_value,
    })),
    predicates: getPredicateRules(db),
  });
});

app.put('/api/kktp', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const subjectId = String(req.body?.subjectId || '');
  const classId = String(req.body?.classId || '');
  const semesterId = String(req.body?.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.body?.academicYearId || settings.activeAcademicYearId);
  const kktpValue = Number(req.body?.kktpValue);

  if (!subjectId || !classId || Number.isNaN(kktpValue) || kktpValue < 0 || kktpValue > 100) {
    res.status(400).json({ error: 'Nilai KKTP harus antara 0 hingga 100.' });
    return;
  }

  const prev = getKktpValue(db, subjectId, classId, semesterId, academicYearId);

  db.prepare(
    `INSERT INTO kktp_settings (id, subject_id, class_id, semester_id, academic_year_id, kktp_value)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(subject_id, class_id, semester_id, academic_year_id)
     DO UPDATE SET kktp_value = excluded.kktp_value`
  ).run(generateId('KKTP'), subjectId, classId, semesterId, academicYearId, kktpValue);

  recalculateContext(db, subjectId, classId, semesterId, academicYearId);

  logActivity(db, {
    user: req.user!,
    action: 'UBAH_KKTP',
    entityType: 'KKTP',
    entityId: `${subjectId}:${classId}`,
    detail: `Mengubah KKTP menjadi ${kktpValue}`,
    oldValue: String(prev),
    newValue: String(kktpValue),
  });

  res.json({ ok: true });
});

app.put('/api/kktp/bulk', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const semesterId = String(req.body?.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.body?.academicYearId || settings.activeAcademicYearId);
  const kktpValue = Number(req.body?.kktpValue);
  const classIds: string[] = Array.isArray(req.body?.classIds) ? req.body.classIds : [];
  const subjectIds: string[] = Array.isArray(req.body?.subjectIds) ? req.body.subjectIds : [];

  if (Number.isNaN(kktpValue) || kktpValue < 0 || kktpValue > 100) {
    res.status(400).json({ error: 'Nilai KKTP harus antara 0 hingga 100.' });
    return;
  }

  const pairs = db
    .prepare(`SELECT subject_id, class_id FROM subject_classes`)
    .all() as Array<{ subject_id: string; class_id: string }>;

  const upsert = db.prepare(
    `INSERT INTO kktp_settings (id, subject_id, class_id, semester_id, academic_year_id, kktp_value)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(subject_id, class_id, semester_id, academic_year_id)
     DO UPDATE SET kktp_value = excluded.kktp_value`
  );

  const affected: Array<[string, string]> = [];
  db.transaction(() => {
    for (const p of pairs) {
      if (classIds.length > 0 && !classIds.includes(p.class_id)) continue;
      if (subjectIds.length > 0 && !subjectIds.includes(p.subject_id)) continue;
      upsert.run(generateId('KKTP'), p.subject_id, p.class_id, semesterId, academicYearId, kktpValue);
      affected.push([p.subject_id, p.class_id]);
    }
  })();

  for (const [sid, cid] of affected) {
    recalculateContext(db, sid, cid, semesterId, academicYearId);
  }

  res.json({ ok: true, count: affected.length });
});

app.put('/api/predicates', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const rules = Array.isArray(req.body?.predicates) ? req.body.predicates : [];
  if (rules.length === 0) {
    res.status(400).json({ error: 'Minimal satu rentang predikat diperlukan.' });
    return;
  }
  db.transaction(() => {
    db.prepare(`DELETE FROM predicate_rules`).run();
    const ins = db.prepare(
      `INSERT INTO predicate_rules (id, label, min_score, max_score, sort_order) VALUES (?, ?, ?, ?, ?)`
    );
    rules.forEach((r: any, idx: number) => {
      ins.run(
        r.id || generateId('PRED'),
        String(r.label || '').trim(),
        Number(r.minScore),
        Number(r.maxScore),
        idx + 1
      );
    });
  })();

  logActivity(db, {
    user: req.user!,
    action: 'UBAH_PREDIKAT',
    entityType: 'PREDIKAT',
    detail: `Memperbarui ${rules.length} aturan rentang predikat`,
  });

  res.json({ ok: true, predicates: getPredicateRules(db) });
});

// ==================== INTEGRATED GRADING WORKSPACE ====================

app.get('/api/grading/gradebook', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const subjectId = String(req.query.subjectId || '');
  const classId = String(req.query.classId || '');
  const semesterId = String(req.query.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.query.academicYearId || settings.activeAcademicYearId);

  if (!subjectId || !classId) {
    res.status(400).json({ error: 'Kelas dan mata pelajaran wajib dipilih.' });
    return;
  }

  if (!canAccessSubjectClass(req.user!, subjectId, classId, academicYearId, false)) {
    res.status(403).json({
      error: 'Akses ditolak. Anda tidak ditugaskan untuk mata pelajaran dan kelas ini.',
    });
    return;
  }

  const data = getGradebookData(db, subjectId, classId, semesterId, academicYearId);
  const canEdit =
    canAccessSubjectClass(req.user!, subjectId, classId, academicYearId, true) &&
    (req.user!.role === 'admin' || data.isGradingOpen);

  res.json({ ...data, canEdit });
});

app.put('/api/grading/config', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const subjectId = String(req.body?.subjectId || '');
  const classId = String(req.body?.classId || '');
  const semesterId = String(req.body?.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.body?.academicYearId || settings.activeAcademicYearId);
  const weightFormatif = Number(req.body?.weightFormatif ?? 40);
  const weightSumatif = Number(req.body?.weightSumatif ?? 40);
  const weightSas = Number(req.body?.weightSas ?? 20);
  const components = Array.isArray(req.body?.components) ? req.body.components : [];

  if (!canAccessSubjectClass(req.user!, subjectId, classId, academicYearId, true)) {
    res.status(403).json({ error: 'Anda tidak memiliki izin mengubah komponen penilaian ini.' });
    return;
  }

  const sem = db.prepare(`SELECT is_grading_open FROM semesters WHERE id = ?`).get(semesterId) as any;
  if (req.user!.role !== 'admin' && sem && !sem.is_grading_open) {
    res.status(423).json({ error: 'Periode penilaian ditutup.' });
    return;
  }

  if (
    Number.isNaN(weightFormatif) ||
    Number.isNaN(weightSumatif) ||
    Number.isNaN(weightSas) ||
    weightFormatif < 0 ||
    weightSumatif < 0 ||
    weightSas < 0 ||
    weightFormatif > 100 ||
    weightSumatif > 100 ||
    weightSas > 100 ||
    Math.abs(weightFormatif + weightSumatif + weightSas - 100) > 0.01
  ) {
    res.status(400).json({ error: 'Bobot masing-masing 0–100% dan total Formatif + Sumatif + SAS harus tepat 100%.' });
    return;
  }

  const finalWF = Math.round(weightFormatif * 100) / 100;
  const finalWS = Math.round(weightSumatif * 100) / 100;
  const finalWSas = Math.round(weightSas * 100) / 100;

  db.prepare(
    `INSERT INTO assessment_configs
      (id, subject_id, class_id, semester_id, academic_year_id, weight_formatif, weight_sumatif, weight_sas, components_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(subject_id, class_id, semester_id, academic_year_id)
     DO UPDATE SET
       weight_formatif = excluded.weight_formatif,
       weight_sumatif = excluded.weight_sumatif,
       weight_sas = excluded.weight_sas,
       components_json = excluded.components_json`
  ).run(
    generateId('CFG'),
    subjectId,
    classId,
    semesterId,
    academicYearId,
    finalWF,
    finalWS,
    finalWSas,
    JSON.stringify(components)
  );

  recalculateContext(db, subjectId, classId, semesterId, academicYearId);

  logActivity(db, {
    user: req.user!,
    action: 'UBAH_KOMPONEN_PENILAIAN',
    entityType: 'KOMPONEN_PENILAIAN',
    entityId: `${subjectId}:${classId}`,
    detail: `Memperbarui konfigurasi komponen & bobot (${finalWF}/${finalWS}/${finalWSas})`,
  });

  realtime.broadcast(
    'grades:updated',
    { subjectId, classId, semesterId, academicYearId, kind: 'config' },
    req.user,
    (u) => canAccessSubjectClass(u, subjectId, classId, academicYearId, false)
  );

  res.json({ ok: true, gradebook: getGradebookData(db, subjectId, classId, semesterId, academicYearId) });
});

app.get('/api/grading/weights-summary', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const academicYearId = String(req.query.academicYearId || settings.activeAcademicYearId);
  const semesterId = String(req.query.semesterId || settings.activeSemesterId);

  const pairs = db
    .prepare(
      `SELECT sc.subject_id, sc.class_id, s.name AS subject_name, s.code AS subject_code, c.name AS class_name,
              ac.weight_formatif, ac.weight_sumatif, ac.weight_sas
       FROM subject_classes sc
       JOIN subjects s ON s.id = sc.subject_id
       JOIN classes c ON c.id = sc.class_id
       LEFT JOIN assessment_configs ac
         ON ac.subject_id = sc.subject_id
        AND ac.class_id = sc.class_id
        AND ac.semester_id = ?
        AND ac.academic_year_id = ?
       ORDER BY c.id ASC, s.name ASC`
    )
    .all(semesterId, academicYearId) as any[];

  const items = pairs.map((p) => ({
    subjectId: p.subject_id,
    subjectCode: p.subject_code,
    subjectName: p.subject_name,
    classId: p.class_id,
    className: p.class_name,
    weightFormatif: p.weight_formatif !== null && p.weight_formatif !== undefined ? Number(p.weight_formatif) : 40,
    weightSumatif: p.weight_sumatif !== null && p.weight_sumatif !== undefined ? Number(p.weight_sumatif) : 40,
    weightSas: p.weight_sas !== null && p.weight_sas !== undefined ? Number(p.weight_sas) : 20,
    isCustom: p.weight_formatif !== null && p.weight_formatif !== undefined,
  }));

  res.json({ items });
});

app.put('/api/grading/weights/bulk', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const semesterId = String(req.body?.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.body?.academicYearId || settings.activeAcademicYearId);
  const targetClassId = req.body?.classId ? String(req.body.classId) : '';
  const targetSubjectId = req.body?.subjectId ? String(req.body.subjectId) : '';
  const weightFormatif = Number(req.body?.weightFormatif);
  const weightSumatif = Number(req.body?.weightSumatif);
  const weightSas = Number(req.body?.weightSas);

  if (
    Number.isNaN(weightFormatif) ||
    Number.isNaN(weightSumatif) ||
    Number.isNaN(weightSas) ||
    weightFormatif < 0 ||
    weightSumatif < 0 ||
    weightSas < 0 ||
    weightFormatif > 100 ||
    weightSumatif > 100 ||
    weightSas > 100 ||
    Math.abs(weightFormatif + weightSumatif + weightSas - 100) > 0.01
  ) {
    res.status(400).json({ error: 'Bobot masing-masing 0–100% dan total Formatif + Sumatif + SAS harus tepat 100%.' });
    return;
  }

  let sql = `SELECT subject_id, class_id FROM subject_classes WHERE 1=1`;
  const params: any[] = [];
  if (targetClassId) {
    sql += ` AND class_id = ?`;
    params.push(targetClassId);
  }
  if (targetSubjectId) {
    sql += ` AND subject_id = ?`;
    params.push(targetSubjectId);
  }
  const pairs = db.prepare(sql).all(...params) as Array<{ subject_id: string; class_id: string }>;

  const upsert = db.prepare(
    `INSERT INTO assessment_configs
      (id, subject_id, class_id, semester_id, academic_year_id, weight_formatif, weight_sumatif, weight_sas, components_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(subject_id, class_id, semester_id, academic_year_id)
     DO UPDATE SET
       weight_formatif = excluded.weight_formatif,
       weight_sumatif = excluded.weight_sumatif,
       weight_sas = excluded.weight_sas`
  );

  const tx = db.transaction(() => {
    for (const pair of pairs) {
      const existing = getAssessmentConfig(db, pair.subject_id, pair.class_id, semesterId, academicYearId);
      upsert.run(
        generateId('CFG'),
        pair.subject_id,
        pair.class_id,
        semesterId,
        academicYearId,
        weightFormatif,
        weightSumatif,
        weightSas,
        JSON.stringify(existing.components)
      );
      recalculateContext(db, pair.subject_id, pair.class_id, semesterId, academicYearId);
    }
  });
  tx();

  logActivity(db, {
    user: req.user!,
    action: 'UBAH_BOBOT_MASSAL',
    entityType: 'KOMPONEN_PENILAIAN',
    entityId: targetClassId || 'SEMUA_KELAS',
    detail: `Menyesuaikan bobot Formatif ${weightFormatif}% / Sumatif ${weightSumatif}% / SAS ${weightSas}% untuk ${pairs.length} pasangan mapel-kelas`,
  });

  realtime.broadcast(
    'grades:updated',
    { semesterId, academicYearId, kind: 'weights_bulk', classId: targetClassId || undefined },
    req.user
  );

  res.json({ ok: true, updatedCount: pairs.length });
});

app.post('/api/grading/scores', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const subjectId = String(req.body?.subjectId || '');
  const classId = String(req.body?.classId || '');
  const semesterId = String(req.body?.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.body?.academicYearId || settings.activeAcademicYearId);
  const changes: Array<{ studentId: string; componentCode: ComponentCode; score: number | null }> =
    Array.isArray(req.body?.changes) ? req.body.changes : [];

  if (!subjectId || !classId) {
    res.status(400).json({ error: 'Kelas dan mata pelajaran wajib ditentukan.' });
    return;
  }

  if (!canAccessSubjectClass(req.user!, subjectId, classId, academicYearId, true)) {
    res.status(403).json({ error: 'Anda tidak ditugaskan untuk mengubah nilai mata pelajaran ini.' });
    return;
  }

  const sem = db.prepare(`SELECT is_grading_open FROM semesters WHERE id = ?`).get(semesterId) as any;
  if (req.user!.role !== 'admin' && sem && !sem.is_grading_open) {
    res.status(423).json({ error: 'Periode penilaian ditutup. Perubahan nilai tidak diizinkan.' });
    return;
  }

  const validCodes = new Set<string>(ALL_COMPONENT_CODES);
  for (const ch of changes) {
    if (!validCodes.has(ch.componentCode)) {
      res.status(400).json({ error: `Komponen penilaian "${ch.componentCode}" tidak valid.` });
      return;
    }
    if (ch.score !== null && (typeof ch.score !== 'number' || Number.isNaN(ch.score) || ch.score < 0 || ch.score > 100)) {
      res.status(400).json({ error: 'Nilai harus berupa angka antara 0 sampai 100.' });
      return;
    }
  }

  const now = new Date().toISOString();
  const getExisting = db.prepare(
    `SELECT score FROM grade_entries
     WHERE student_id = ? AND subject_id = ? AND class_id = ? AND semester_id = ? AND academic_year_id = ? AND component_code = ?`
  );
  const upsertEntry = db.prepare(
    `INSERT INTO grade_entries
      (id, student_id, subject_id, class_id, semester_id, academic_year_id, component_code, score, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(student_id, subject_id, class_id, semester_id, academic_year_id, component_code)
     DO UPDATE SET score = excluded.score, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  );
  const insertHist = db.prepare(
    `INSERT INTO grade_history
      (id, student_id, subject_id, class_id, semester_id, academic_year_id, component_code, old_value, new_value, changed_by_id, changed_by_name, changed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  let updatedCount = 0;

  db.transaction(() => {
    for (const ch of changes) {
      const prevRow = getExisting.get(
        ch.studentId,
        subjectId,
        classId,
        semesterId,
        academicYearId,
        ch.componentCode
      ) as { score: number | null } | undefined;
      const oldVal = prevRow ? prevRow.score : null;
      const newVal = ch.score;

      if (oldVal === newVal) continue;

      upsertEntry.run(
        generateId('GRD'),
        ch.studentId,
        subjectId,
        classId,
        semesterId,
        academicYearId,
        ch.componentCode,
        newVal,
        req.user!.id,
        now
      );

      insertHist.run(
        generateId('GH'),
        ch.studentId,
        subjectId,
        classId,
        semesterId,
        academicYearId,
        ch.componentCode,
        oldVal,
        newVal,
        req.user!.id,
        req.user!.fullName,
        now
      );

      logActivity(db, {
        user: req.user!,
        action: oldVal === null ? 'INPUT_NILAI' : 'UBAH_NILAI',
        entityType: 'NILAI',
        entityId: `${ch.studentId}:${subjectId}:${ch.componentCode}`,
        detail: `Nilai ${ch.componentCode} murid ${ch.studentId}`,
        oldValue: oldVal === null ? null : String(oldVal),
        newValue: newVal === null ? null : String(newVal),
      });

      updatedCount++;
    }
  })();

  recalculateContext(db, subjectId, classId, semesterId, academicYearId);

  const gradebook = getGradebookData(db, subjectId, classId, semesterId, academicYearId);
  if (updatedCount > 0) {
    realtime.broadcast(
      'grades:updated',
      { subjectId, classId, semesterId, academicYearId, updatedCount },
      req.user,
      (u) => canAccessSubjectClass(u, subjectId, classId, academicYearId, false)
    );
  }
  res.json({ ok: true, updatedCount, gradebook });
});

// ==================== CAPAIAN PEMBELAJARAN (CP) & MAPPING ====================

app.get('/api/cp', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const subjectId = req.query.subjectId ? String(req.query.subjectId) : '';
  const classId = req.query.classId ? String(req.query.classId) : '';
  const semesterId = String(req.query.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.query.academicYearId || settings.activeAcademicYearId);

  if (subjectId && classId) {
    if (!canAccessSubjectClass(req.user!, subjectId, classId, academicYearId, false)) {
      res.status(403).json({ error: 'Akses ditolak untuk CP mata pelajaran ini.' });
      return;
    }
    res.json({ cps: getCpsForContext(db, subjectId, classId, semesterId, academicYearId) });
    return;
  }

  // List all CPs accessible to this user
  const rows = db
    .prepare(
      `SELECT cp.*, s.name AS subject_name, c.name AS class_name
       FROM capaian_pembelajaran cp
       JOIN subjects s ON s.id = cp.subject_id
       JOIN classes c ON c.id = cp.class_id
       WHERE cp.semester_id = ? AND cp.academic_year_id = ?
       ORDER BY c.id, s.name, cp.code`
    )
    .all(semesterId, academicYearId) as any[];

  const mapStmt = db.prepare(`SELECT component_code FROM cp_mappings WHERE cp_id = ?`);
  const filtered = rows.filter((r) =>
    canAccessSubjectClass(req.user!, r.subject_id, r.class_id, academicYearId, false)
  );

  res.json({
    cps: filtered.map((r) => ({
      id: r.id,
      code: r.code,
      element: r.element,
      competency: r.competency,
      description: r.description,
      indicator: r.indicator,
      subjectId: r.subject_id,
      subjectName: r.subject_name,
      classId: r.class_id,
      className: r.class_name,
      semesterId: r.semester_id,
      academicYearId: r.academic_year_id,
      mappedComponents: (mapStmt.all(r.id) as any[]).map((m) => m.component_code),
    })),
  });
});

app.post('/api/cp', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const subjectId = String(req.body?.subjectId || '');
  const classId = String(req.body?.classId || '');
  const semesterId = String(req.body?.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.body?.academicYearId || settings.activeAcademicYearId);
  const code = String(req.body?.code || '').trim();
  const element = String(req.body?.element || '').trim();
  const competency = String(req.body?.competency || '').trim();
  const description = String(req.body?.description || '').trim();
  const indicator = String(req.body?.indicator || '').trim();
  const mappedComponents: ComponentCode[] = Array.isArray(req.body?.mappedComponents)
    ? req.body.mappedComponents
    : [];

  if (!subjectId || !classId || !code || !competency || !description) {
    res.status(400).json({ error: 'Kode CP, kompetensi, dan deskripsi CP wajib diisi.' });
    return;
  }

  if (!canAccessSubjectClass(req.user!, subjectId, classId, academicYearId, true)) {
    res.status(403).json({ error: 'Anda tidak memiliki izin mengelola CP mata pelajaran ini.' });
    return;
  }

  const id = generateId('CP');
  db.transaction(() => {
    db.prepare(
      `INSERT INTO capaian_pembelajaran
        (id, code, element, competency, description, indicator, subject_id, class_id, semester_id, academic_year_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, code, element, competency, description, indicator, subjectId, classId, semesterId, academicYearId);

    const insMap = db.prepare(`INSERT OR IGNORE INTO cp_mappings (id, cp_id, component_code) VALUES (?, ?, ?)`);
    for (const comp of mappedComponents) {
      if (ALL_COMPONENT_CODES.includes(comp)) {
        insMap.run(generateId('CPM'), id, comp);
      }
    }
  })();

  recalculateContext(db, subjectId, classId, semesterId, academicYearId);

  logActivity(db, {
    user: req.user!,
    action: 'TAMBAH_CP',
    entityType: 'CAPAIAN_PEMBELAJARAN',
    entityId: id,
    detail: `Menambahkan ${code} (${competency})`,
  });

  realtime.broadcast(
    'cp:updated',
    { subjectId, classId, semesterId, academicYearId, cpId: id },
    req.user,
    (u) => canAccessSubjectClass(u, subjectId, classId, academicYearId, false)
  );
  res.json({ ok: true, id, cps: getCpsForContext(db, subjectId, classId, semesterId, academicYearId) });
});

app.put('/api/cp/:id', requireAuth, (req: AuthedRequest, res) => {
  const { id } = req.params;
  const cur = db.prepare(`SELECT * FROM capaian_pembelajaran WHERE id = ?`).get(id) as any;
  if (!cur) {
    res.status(404).json({ error: 'CP tidak ditemukan.' });
    return;
  }

  if (!canAccessSubjectClass(req.user!, cur.subject_id, cur.class_id, cur.academic_year_id, true)) {
    res.status(403).json({ error: 'Anda tidak memiliki izin mengubah CP ini.' });
    return;
  }

  const code = String(req.body?.code ?? cur.code).trim();
  const element = String(req.body?.element ?? cur.element).trim();
  const competency = String(req.body?.competency ?? cur.competency).trim();
  const description = String(req.body?.description ?? cur.description).trim();
  const indicator = String(req.body?.indicator ?? cur.indicator).trim();
  const mappedComponents: ComponentCode[] | undefined = Array.isArray(req.body?.mappedComponents)
    ? req.body.mappedComponents
    : undefined;

  db.transaction(() => {
    db.prepare(
      `UPDATE capaian_pembelajaran SET code = ?, element = ?, competency = ?, description = ?, indicator = ? WHERE id = ?`
    ).run(code, element, competency, description, indicator, id);

    if (mappedComponents) {
      db.prepare(`DELETE FROM cp_mappings WHERE cp_id = ?`).run(id);
      const insMap = db.prepare(`INSERT OR IGNORE INTO cp_mappings (id, cp_id, component_code) VALUES (?, ?, ?)`);
      for (const comp of mappedComponents) {
        if (ALL_COMPONENT_CODES.includes(comp)) {
          insMap.run(generateId('CPM'), id, comp);
        }
      }
    }
  })();

  recalculateContext(db, cur.subject_id, cur.class_id, cur.semester_id, cur.academic_year_id);

  logActivity(db, {
    user: req.user!,
    action: 'UBAH_CP',
    entityType: 'CAPAIAN_PEMBELAJARAN',
    entityId: id,
    detail: `Memperbarui ${code} & pemetaan asesmen`,
  });

  realtime.broadcast(
    'cp:updated',
    {
      subjectId: cur.subject_id,
      classId: cur.class_id,
      semesterId: cur.semester_id,
      academicYearId: cur.academic_year_id,
      cpId: id,
    },
    req.user,
    (u) => canAccessSubjectClass(u, cur.subject_id, cur.class_id, cur.academic_year_id, false)
  );

  res.json({
    ok: true,
    cps: getCpsForContext(db, cur.subject_id, cur.class_id, cur.semester_id, cur.academic_year_id),
  });
});

app.delete('/api/cp/:id', requireAuth, (req: AuthedRequest, res) => {
  const { id } = req.params;
  const cur = db.prepare(`SELECT * FROM capaian_pembelajaran WHERE id = ?`).get(id) as any;
  if (!cur) {
    res.status(404).json({ error: 'CP tidak ditemukan.' });
    return;
  }
  if (!canAccessSubjectClass(req.user!, cur.subject_id, cur.class_id, cur.academic_year_id, true)) {
    res.status(403).json({ error: 'Anda tidak memiliki izin menghapus CP ini.' });
    return;
  }
  db.prepare(`DELETE FROM capaian_pembelajaran WHERE id = ?`).run(id);
  recalculateContext(db, cur.subject_id, cur.class_id, cur.semester_id, cur.academic_year_id);

  logActivity(db, {
    user: req.user!,
    action: 'HAPUS_CP',
    entityType: 'CAPAIAN_PEMBELAJARAN',
    entityId: id,
    detail: `Menghapus CP ${cur.code}`,
  });

  realtime.broadcast(
    'cp:updated',
    {
      subjectId: cur.subject_id,
      classId: cur.class_id,
      semesterId: cur.semester_id,
      academicYearId: cur.academic_year_id,
      cpId: id,
    },
    req.user,
    (u) => canAccessSubjectClass(u, cur.subject_id, cur.class_id, cur.academic_year_id, false)
  );

  res.json({ ok: true });
});

// ==================== REPORT DESCRIPTIONS ====================

app.post('/api/descriptions/generate', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const subjectId = String(req.body?.subjectId || '');
  const classId = String(req.body?.classId || '');
  const semesterId = String(req.body?.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.body?.academicYearId || settings.activeAcademicYearId);
  const studentId = req.body?.studentId ? String(req.body.studentId) : null;
  const forceOverwriteEdited = Boolean(req.body?.forceOverwriteEdited);

  if (!canAccessSubjectClass(req.user!, subjectId, classId, academicYearId, true)) {
    res.status(403).json({ error: 'Anda tidak memiliki izin menghasilkan deskripsi untuk kelas/mapel ini.' });
    return;
  }

  const gb = getGradebookData(db, subjectId, classId, semesterId, academicYearId);
  const enabledCodes = new Set<ComponentCode>(
    gb.config.components.filter((c) => c.enabled).map((c) => c.code)
  );
  const now = new Date().toISOString();

  const targetRows = studentId ? gb.rows.filter((r) => r.studentId === studentId) : gb.rows;

  const upsert = db.prepare(
    `INSERT INTO report_descriptions
      (id, student_id, subject_id, class_id, semester_id, academic_year_id,
       generated_text, final_text, status, is_edited, needs_update, source_signature, approved_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, NULL, ?)
     ON CONFLICT(student_id, subject_id, class_id, semester_id, academic_year_id)
     DO UPDATE SET
       generated_text = excluded.generated_text,
       final_text = excluded.final_text,
       status = excluded.status,
       is_edited = 0,
       needs_update = 0,
       source_signature = excluded.source_signature,
       approved_at = NULL,
       updated_at = excluded.updated_at`
  );

  let generatedCount = 0;
  let skippedEdited = 0;

  db.transaction(() => {
    for (const row of targetRows) {
      const existing = gb.descriptionsByStudent[row.studentId];
      if (existing && existing.id && existing.isEdited && !forceOverwriteEdited) {
        skippedEdited++;
        continue;
      }
      const gen = generateReportDescription(row.studentId, row.scores, gb.cps, gb.kktp, enabledCodes);
      upsert.run(
        generateId('DESC'),
        row.studentId,
        subjectId,
        classId,
        semesterId,
        academicYearId,
        gen.text,
        gen.text,
        gen.status,
        gen.sourceSignature,
        now
      );
      generatedCount++;
    }
  })();

  logActivity(db, {
    user: req.user!,
    action: 'GENERATE_DESKRIPSI',
    entityType: 'DESKRIPSI_RAPOR',
    entityId: `${subjectId}:${classId}`,
    detail: `Menghasilkan ${generatedCount} deskripsi rapor otomatis (${skippedEdited} dilewati karena sudah diedit)`,
  });

  realtime.broadcast(
    'descriptions:updated',
    { subjectId, classId, semesterId, academicYearId, generatedCount },
    req.user,
    (u) => canAccessSubjectClass(u, subjectId, classId, academicYearId, false)
  );

  res.json({
    ok: true,
    generatedCount,
    skippedEdited,
    gradebook: getGradebookData(db, subjectId, classId, semesterId, academicYearId),
  });
});

app.put('/api/descriptions', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const studentId = String(req.body?.studentId || '');
  const subjectId = String(req.body?.subjectId || '');
  const classId = String(req.body?.classId || '');
  const semesterId = String(req.body?.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.body?.academicYearId || settings.activeAcademicYearId);
  const rawText = String(req.body?.finalText || '').trim();
  const approve = Boolean(req.body?.approve);

  if (!canAccessSubjectClass(req.user!, subjectId, classId, academicYearId, true)) {
    res.status(403).json({ error: 'Anda tidak memiliki izin mengubah deskripsi rapor ini.' });
    return;
  }

  // Enforce "Murid" diction rule
  if (/\b(peserta didik|siswa)\b/i.test(rawText)) {
    res.status(400).json({
      error: 'Deskripsi rapor wajib menggunakan diksi "Murid" (jangan gunakan kata "siswa" atau "peserta didik").',
    });
    return;
  }

  if (approve && !rawText) {
    res.status(400).json({ error: 'Deskripsi belum terisi sehingga belum dapat disetujui.' });
    return;
  }

  const gb = getGradebookData(db, subjectId, classId, semesterId, academicYearId);
  const studentRow = gb.rows.find((r) => r.studentId === studentId);
  const sig = studentRow ? computeCpSourceSignature(studentRow.scores, gb.cps, gb.kktp) : '';
  const now = new Date().toISOString();

  const status = approve ? 'DISETUJUI' : rawText ? 'DIEDIT' : 'DATA CAPAIAN BELUM LENGKAP';

  db.prepare(
    `INSERT INTO report_descriptions
      (id, student_id, subject_id, class_id, semester_id, academic_year_id,
       generated_text, final_text, status, is_edited, needs_update, source_signature, approved_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)
     ON CONFLICT(student_id, subject_id, class_id, semester_id, academic_year_id)
     DO UPDATE SET
       final_text = excluded.final_text,
       status = excluded.status,
       is_edited = 1,
       needs_update = 0,
       source_signature = excluded.source_signature,
       approved_at = excluded.approved_at,
       updated_at = excluded.updated_at`
  ).run(
    generateId('DESC'),
    studentId,
    subjectId,
    classId,
    semesterId,
    academicYearId,
    rawText,
    rawText,
    status,
    sig,
    approve ? now : null,
    now
  );

  logActivity(db, {
    user: req.user!,
    action: approve ? 'SETUJUI_DESKRIPSI' : 'UBAH_DESKRIPSI',
    entityType: 'DESKRIPSI_RAPOR',
    entityId: `${studentId}:${subjectId}`,
    detail: `${approve ? 'Menyetujui' : 'Menyimpan edit'} deskripsi rapor murid ${studentId}`,
  });

  realtime.broadcast(
    'descriptions:updated',
    { subjectId, classId, semesterId, academicYearId, studentId },
    req.user,
    (u) => canAccessSubjectClass(u, subjectId, classId, academicYearId, false)
  );

  res.json({ ok: true, gradebook: getGradebookData(db, subjectId, classId, semesterId, academicYearId) });
});

// ==================== LEGER, MONITORING, RANKING & RAPOR ====================

app.get('/api/leger', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const classId = String(req.query.classId || '');
  const semesterId = String(req.query.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.query.academicYearId || settings.activeAcademicYearId);

  if (!classId) {
    res.status(400).json({ error: 'Kelas wajib dipilih.' });
    return;
  }

  if (!canAccessClassOverview(req.user!, classId, academicYearId)) {
    res.status(403).json({ error: 'Anda hanya dapat mengakses leger untuk kelas tanggung jawab Anda.' });
    return;
  }

  res.json({ leger: buildLegerForClass(db, classId, semesterId, academicYearId) });
});

app.get('/api/monitoring', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const semesterId = String(req.query.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.query.academicYearId || settings.activeAcademicYearId);
  const filterClassId = req.query.classId ? String(req.query.classId) : null;

  let classes = db.prepare(`SELECT * FROM classes ORDER BY id ASC`).all() as any[];
  if (filterClassId) {
    classes = classes.filter((c) => c.id === filterClassId);
  }
  if (req.user!.role === 'wali_kelas' || req.user!.role === 'guru') {
    classes = classes.filter((c) => canAccessClassOverview(req.user!, c.id, academicYearId));
  }

  const items: Array<{
    classId: string;
    className: string;
    subjectId: string;
    subjectName: string;
    teacherName: string;
    studentCount: number;
    completeCount: number;
    incompleteCount: number;
    approvedDescCount: number;
    cpCount: number;
    completionPct: number;
    status: string;
  }> = [];

  for (const cls of classes) {
    const subjects = db
      .prepare(
        `SELECT s.id, s.name FROM subjects s
         JOIN subject_classes sc ON sc.subject_id = s.id
         WHERE sc.class_id = ? ORDER BY s.name`
      )
      .all(cls.id) as Array<{ id: string; name: string }>;

    for (const subj of subjects) {
      const teacherRow = db
        .prepare(
          `SELECT t.full_name FROM teaching_assignments ta
           JOIN teachers t ON t.id = ta.teacher_id
           WHERE ta.subject_id = ? AND ta.class_id = ? AND ta.academic_year_id = ? LIMIT 1`
        )
        .get(subj.id, cls.id, academicYearId) as { full_name: string } | undefined;

      const gb = getGradebookData(db, subj.id, cls.id, semesterId, academicYearId);
      const total = gb.rows.length;
      const complete = gb.rows.filter((r) => r.finalScore !== null).length;
      const approvedDescCount = Object.values(gb.descriptionsByStudent).filter(
        (d) => d.status === 'DISETUJUI'
      ).length;

      items.push({
        classId: cls.id,
        className: cls.name,
        subjectId: subj.id,
        subjectName: subj.name,
        teacherName: teacherRow?.full_name || 'Belum Diatur',
        studentCount: total,
        completeCount: complete,
        incompleteCount: total - complete,
        approvedDescCount,
        cpCount: gb.cps.length,
        completionPct: total > 0 ? Math.round((complete / total) * 100) : 0,
        status:
          total === 0
            ? 'BELUM ADA MURID'
            : complete === total
              ? 'LENGKAP'
              : complete === 0
                ? 'BELUM DIINPUT'
                : 'PROSES PENILAIAN',
      });
    }
  }

  res.json({ items });
});

app.get('/api/rankings', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const semesterId = String(req.query.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.query.academicYearId || settings.activeAcademicYearId);
  const mode = req.query.mode === 'paralel' ? 'paralel' : 'kelas';
  const classId = req.query.classId ? String(req.query.classId) : '';
  const gradeLevel = req.query.gradeLevel ? String(req.query.gradeLevel) : '';

  if (mode === 'kelas' && classId) {
    if (!canAccessClassOverview(req.user!, classId, academicYearId)) {
      res.status(403).json({ error: 'Akses peringkat kelas ditolak.' });
      return;
    }
    const leger = buildLegerForClass(db, classId, semesterId, academicYearId);
    const sorted = [...leger.rows].sort((a, b) => {
      if (a.rank !== null && b.rank !== null) return a.rank - b.rank;
      if (a.rank !== null) return -1;
      if (b.rank !== null) return 1;
      return a.studentName.localeCompare(b.studentName);
    });
    res.json({
      mode: 'kelas',
      classRoom: leger.classRoom,
      semester: leger.semester,
      academicYear: leger.academicYear,
      isRankingFinal: leger.isRankingFinal,
      incompleteStudentCount: leger.incompleteStudentCount,
      rows: sorted,
    });
    return;
  }

  // Parallel ranking across classes (optional gradeLevel X / XI / XII filter)
  if (req.user!.role !== 'admin' && req.user!.role !== 'kepala_sekolah') {
    res.status(403).json({ error: 'Peringkat paralel hanya tersedia untuk Administrator dan Kepala Sekolah.' });
    return;
  }

  let classes = db.prepare(`SELECT * FROM classes ORDER BY id ASC`).all() as any[];
  if (gradeLevel) classes = classes.filter((c) => c.grade_level === gradeLevel);

  const allRows: Array<LegerStudentRow & { gradeLevel: string; parallelRank: number | null }> = [];
  let semObj: any = null;
  let yearObj: any = null;

  for (const cls of classes) {
    const leger = buildLegerForClass(db, cls.id, semesterId, academicYearId);
    semObj = leger.semester;
    yearObj = leger.academicYear;
    for (const r of leger.rows) {
      allRows.push({ ...r, gradeLevel: cls.grade_level, parallelRank: null });
    }
  }

  const eligible = allRows
    .filter((r) => r.allMandatoryComplete && r.averageScore !== null)
    .sort((a, b) => (b.averageScore ?? 0) - (a.averageScore ?? 0));

  let curRank = 0;
  let prevAvg: number | null = null;
  eligible.forEach((entry, idx) => {
    if (prevAvg === null || entry.averageScore !== prevAvg) {
      curRank = idx + 1;
      prevAvg = entry.averageScore;
    }
    entry.parallelRank = curRank;
    entry.rank = curRank;
  });

  allRows.sort((a, b) => {
    if (a.rank !== null && b.rank !== null) return a.rank - b.rank;
    if (a.rank !== null) return -1;
    if (b.rank !== null) return 1;
    return a.studentName.localeCompare(b.studentName);
  });

  const incompleteStudentCount = allRows.filter((r) => !r.allMandatoryComplete).length;
  res.json({
    mode: 'paralel',
    gradeLevel: gradeLevel || 'SEMUA',
    semester: semObj,
    academicYear: yearObj,
    isRankingFinal: allRows.length > 0 && incompleteStudentCount === 0,
    incompleteStudentCount,
    rows: allRows,
  });
});

function buildStudentRaporPayload(
  student: any,
  leger: ReturnType<typeof buildLegerForClass>,
  settings: ReturnType<typeof getSchoolSettings>,
  semesterId: string,
  academicYearId: string
) {
  const legerStudent = leger.rows.find((r) => r.studentId === student.id);

  const subjectItems = leger.subjects.map((subj) => {
    const scoreInfo = legerStudent?.subjectScores[subj.id];
    const descRow = db
      .prepare(
        `SELECT final_text, status, approved_at FROM report_descriptions
         WHERE student_id = ? AND subject_id = ? AND class_id = ? AND semester_id = ? AND academic_year_id = ?`
      )
      .get(student.id, subj.id, student.class_id, semesterId, academicYearId) as any;

    const teacherRow = db
      .prepare(
        `SELECT t.full_name FROM teaching_assignments ta JOIN teachers t ON t.id = ta.teacher_id
         WHERE ta.subject_id = ? AND ta.class_id = ? AND ta.academic_year_id = ? LIMIT 1`
      )
      .get(subj.id, student.class_id, academicYearId) as any;

    return {
      subjectId: subj.id,
      subjectCode: subj.code,
      subjectName: subj.name,
      category: subj.category,
      teacherName: teacherRow?.full_name || 'Belum Diatur',
      kktp: scoreInfo?.kktp ?? 75,
      finalScore: scoreInfo?.finalScore ?? null,
      predicate: scoreInfo?.predicate ?? '—',
      status: scoreInfo?.status ?? 'BELUM DIINPUT',
      description: descRow?.status === 'DISETUJUI' ? descRow.final_text : '',
      draftDescription: descRow?.final_text || '',
      descriptionStatus: descRow?.status || 'DATA CAPAIAN BELUM LENGKAP',
      isApproved: descRow?.status === 'DISETUJUI',
    };
  });

  const noteRow = db
    .prepare(
      `SELECT * FROM homeroom_notes
       WHERE student_id = ? AND class_id = ? AND semester_id = ? AND academic_year_id = ?`
    )
    .get(student.id, student.class_id, semesterId, academicYearId) as any;

  return {
    school: settings,
    semester: leger.semester,
    academicYear: leger.academicYear,
    classRoom: leger.classRoom,
    student: {
      id: student.id,
      nis: student.nis,
      nisn: student.nisn,
      fullName: student.full_name,
      gender: student.gender,
      classId: student.class_id,
      className: student.class_name,
    },
    subjects: subjectItems,
    summary: {
      averageScore: legerStudent?.averageScore ?? null,
      rank: legerStudent?.rank ?? null,
      totalStudents: leger.rows.length,
      rankingStatus: legerStudent?.rankingStatus ?? 'BELUM DAPAT DIPERINGKATKAN',
      allDescriptionsApproved:
        subjectItems.length > 0 && subjectItems.every((s) => s.isApproved),
    },
    homeroomNote: noteRow
      ? {
          note: noteRow.note,
          attendanceSick: noteRow.attendance_sick,
          attendancePermit: noteRow.attendance_permit,
          attendanceAbsent: noteRow.attendance_absent,
        }
      : {
          note: '',
          attendanceSick: 0,
          attendancePermit: 0,
          attendanceAbsent: 0,
        },
  };
}

// Combined class report cards endpoint (all students sorted A-Z for single-PDF print)
app.get('/api/rapor/class/:classId', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const { classId } = req.params;
  const semesterId = String(req.query.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.query.academicYearId || settings.activeAcademicYearId);

  if (!canAccessClassOverview(req.user!, classId, academicYearId)) {
    res.status(403).json({ error: 'Anda tidak memiliki izin mengunduh rapor gabungan kelas ini.' });
    return;
  }

  const classRow = db.prepare(`SELECT id, name FROM classes WHERE id = ?`).get(classId) as any;
  if (!classRow) {
    res.status(404).json({ error: 'Kelas tidak ditemukan.' });
    return;
  }

  const leger = buildLegerForClass(db, classId, semesterId, academicYearId);
  const students = db
    .prepare(
      `SELECT s.*, c.name AS class_name, c.grade_level, c.track
       FROM students s JOIN classes c ON c.id = s.class_id
       WHERE s.class_id = ? AND s.is_active = 1
       ORDER BY LOWER(s.full_name) ASC`
    )
    .all(classId) as any[];

  const rapors = students.map((st) =>
    buildStudentRaporPayload(st, leger, settings, semesterId, academicYearId)
  );

  res.json({
    classRoom: leger.classRoom,
    semester: leger.semester,
    academicYear: leger.academicYear,
    count: rapors.length,
    rapors,
  });
});

app.get('/api/rapor/:studentId', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const { studentId } = req.params;
  const semesterId = String(req.query.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.query.academicYearId || settings.activeAcademicYearId);

  const student = db
    .prepare(
      `SELECT s.*, c.name AS class_name, c.grade_level, c.track
       FROM students s JOIN classes c ON c.id = s.class_id WHERE s.id = ?`
    )
    .get(studentId) as any;

  if (!student) {
    res.status(404).json({ error: 'Murid tidak ditemukan.' });
    return;
  }

  // Allow admin, kepala_sekolah, homeroom teacher of class, or subject teacher of that class
  const isHomeroomOrAdmin = canAccessClassOverview(req.user!, student.class_id, academicYearId);
  const teachesClass =
    req.user!.teacherId &&
    Boolean(
      db
        .prepare(
          `SELECT 1 FROM teaching_assignments WHERE teacher_id = ? AND class_id = ? AND academic_year_id = ? LIMIT 1`
        )
        .get(req.user!.teacherId, student.class_id, academicYearId)
    );

  if (!isHomeroomOrAdmin && !teachesClass) {
    res.status(403).json({ error: 'Anda tidak memiliki izin mengakses rapor murid ini.' });
    return;
  }

  const leger = buildLegerForClass(db, student.class_id, semesterId, academicYearId);
  res.json(buildStudentRaporPayload(student, leger, settings, semesterId, academicYearId));
});

app.put('/api/homeroom-notes', requireAuth, (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const studentId = String(req.body?.studentId || '');
  const classId = String(req.body?.classId || '');
  const semesterId = String(req.body?.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.body?.academicYearId || settings.activeAcademicYearId);

  if (req.user!.role !== 'admin' && req.user!.homeroomClassId !== classId) {
    res.status(403).json({ error: 'Hanya wali kelas atau administrator yang dapat mengubah catatan wali kelas.' });
    return;
  }

  db.prepare(
    `INSERT INTO homeroom_notes
      (id, student_id, class_id, semester_id, academic_year_id, note, attendance_sick, attendance_permit, attendance_absent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(student_id, class_id, semester_id, academic_year_id)
     DO UPDATE SET
       note = excluded.note,
       attendance_sick = excluded.attendance_sick,
       attendance_permit = excluded.attendance_permit,
       attendance_absent = excluded.attendance_absent`
  ).run(
    generateId('NOTE'),
    studentId,
    classId,
    semesterId,
    academicYearId,
    String(req.body?.note || '').trim(),
    Math.max(0, Number(req.body?.attendanceSick || 0)),
    Math.max(0, Number(req.body?.attendancePermit || 0)),
    Math.max(0, Number(req.body?.attendanceAbsent || 0))
  );

  res.json({ ok: true });
});

// ==================== GOOGLE SHEETS SYNC PAYLOAD & METADATA ====================

app.get('/api/sheets/payload', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const settings = getSchoolSettings(db);
  const semesterId = String(req.query.semesterId || settings.activeSemesterId);
  const academicYearId = String(req.query.academicYearId || settings.activeAcademicYearId);
  const sheets = buildAll22SheetsPayload(db, semesterId, academicYearId);
  res.json({ sheets, settings });
});

app.put('/api/sheets/metadata', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const googleSheetId = String(req.body?.googleSheetId || '').trim();
  const rawUrl = String(req.body?.googleSheetUrl || '').trim();
  const googleSheetUrl = rawUrl.startsWith('https://docs.google.com/spreadsheets/')
    ? rawUrl
    : googleSheetId
      ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(googleSheetId)}/edit`
      : '';
  const lastSyncedAt = new Date().toISOString();

  db.prepare(
    `UPDATE school_settings SET google_sheet_id = ?, google_sheet_url = ?, last_synced_at = ?`
  ).run(googleSheetId, googleSheetUrl, lastSyncedAt);

  logActivity(db, {
    user: req.user!,
    action: 'SINKRONISASI_GOOGLE_SHEETS',
    entityType: 'GOOGLE_SHEETS',
    entityId: googleSheetId,
    detail: `Sinkronisasi 22 sheet akademik ke Google Sheets (${googleSheetId})`,
  });

  const updatedSettings = getSchoolSettings(db);
  realtime.broadcast(
    'sheets:synced',
    { googleSheetId, lastSyncedAt },
    req.user,
    (u) => u.role === 'admin' || u.role === 'kepala_sekolah'
  );

  res.json({ ok: true, settings: updatedSettings });
});

// ==================== BACKUP & LOGS ====================

app.get('/api/backup/export', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const tables = [
    'school_settings',
    'academic_years',
    'semesters',
    'classes',
    'teachers',
    'students',
    'subjects',
    'subject_classes',
    'teaching_assignments',
    'homeroom_assignments',
    'assessment_configs',
    'grade_entries',
    'grade_history',
    'final_grades',
    'capaian_pembelajaran',
    'cp_mappings',
    'cp_achievements',
    'report_descriptions',
    'kktp_settings',
    'predicate_rules',
    'homeroom_notes',
    'class_schedules',
    'teaching_journals',
    'activity_logs',
  ];

  const snapshot: Record<string, any[]> = {};
  for (const t of tables) {
    snapshot[t] = db.prepare(`SELECT * FROM ${t}`).all();
  }

  logActivity(db, {
    user: req.user!,
    action: 'BACKUP_DATA',
    entityType: 'SYSTEM',
    detail: 'Mengunduh cadangan (backup) lengkap database SIAKAD',
  });

  res.json({
    exportedAt: new Date().toISOString(),
    school: 'SMAS KRISTEN AMAHAI',
    dbSizeBytes: fs.existsSync(getDbPath()) ? fs.statSync(getDbPath()).size : 0,
    tables: snapshot,
  });
});

app.get('/api/logs', requireAuth, requireRoles('admin'), (req: AuthedRequest, res) => {
  const limit = Math.min(500, Math.max(20, Number(req.query.limit || 200)));
  const rows = db
    .prepare(`SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT ?`)
    .all(limit) as any[];

  res.json({
    logs: rows.map((l) => ({
      id: l.id,
      userId: l.user_id,
      username: l.username,
      userFullName: l.user_full_name,
      role: l.role,
      action: l.action,
      entityType: l.entity_type,
      entityId: l.entity_id,
      detail: l.detail,
      oldValue: l.old_value,
      newValue: l.new_value,
      createdAt: l.created_at,
    })),
  });
});

// ==================== START SERVER & VITE ====================

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const disableHmr = process.env.DISABLE_HMR === 'true';

    // When HMR is disabled, Vite 8 still injects /@vite/client which attempts a WebSocket
    // connection to port 24678 and throws an unhandled rejection. Serve a clean zero-WS
    // module implementing the exact 5 exports Vite dev modules use (CSS injection & hot stub).
    if (disableHmr) {
      const noHmrViteClient = `
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || !queryToInject) return url;
  const sep = url.includes('?') ? '&' : '?';
  return url + sep + queryToInject;
}
export class ErrorOverlay extends HTMLElement {}
`;
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(noHmrViteClient);
      });
    }

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: !disableHmr,
        ws: disableHmr ? false : ({ server: httpServer, path: '/__vite_hmr' } as any),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `SIAKAD SMAS Kristen Amahai server + WebSocket (/ws) listening on http://localhost:${PORT}`
    );
  });
}

startServer();
