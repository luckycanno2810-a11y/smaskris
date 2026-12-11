import type Database from 'better-sqlite3';
import {
  ALL_COMPONENT_CODES,
  AssessmentConfig,
  CapaianPembelajaran,
  ClassRoom,
  ComponentCode,
  ComponentRule,
  LegerResponse,
  LegerStudentRow,
  PredicateRule,
  ReportDescriptionRecord,
  SchoolSettings,
  StudentScoreRow,
  Subject,
} from '../src/types/academic.ts';
import {
  analyzeStudentCpAchievements,
  calculateStudentGrade,
  computeCpSourceSignature,
  DEFAULT_COMPONENTS,
  DEFAULT_PREDICATES,
  generateReportDescription,
  round2,
} from '../src/lib/grading.ts';
import { generateId } from './auth.ts';

export function getSchoolSettings(db: Database.Database): SchoolSettings {
  const row = db.prepare(`SELECT * FROM school_settings LIMIT 1`).get() as any;
  return {
    id: row.id,
    schoolName: row.school_name,
    appName: row.app_name,
    address: row.address,
    location: row.location,
    principalName: row.principal_name,
    principalNip: row.principal_nip,
    npsn: row.npsn,
    documentCode: row.document_code,
    documentCity: row.document_city,
    reportDate: row.report_date,
    logoUrl: row.logo_url,
    activeAcademicYearId: row.active_academic_year_id,
    activeSemesterId: row.active_semester_id,
    googleSheetId: row.google_sheet_id || '',
    googleSheetUrl: row.google_sheet_url || '',
    lastSyncedAt: row.last_synced_at || null,
  };
}

export function getPredicateRules(db: Database.Database): PredicateRule[] {
  const rows = db
    .prepare(`SELECT id, label, min_score, max_score, sort_order FROM predicate_rules ORDER BY sort_order ASC`)
    .all() as any[];
  if (rows.length === 0) return DEFAULT_PREDICATES;
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    minScore: r.min_score,
    maxScore: r.max_score,
    sortOrder: r.sort_order,
  }));
}

export function getKktpValue(
  db: Database.Database,
  subjectId: string,
  classId: string,
  semesterId: string,
  academicYearId: string
): number {
  const row = db
    .prepare(
      `SELECT kktp_value FROM kktp_settings
       WHERE subject_id = ? AND class_id = ? AND semester_id = ? AND academic_year_id = ?`
    )
    .get(subjectId, classId, semesterId, academicYearId) as { kktp_value: number } | undefined;
  return row ? row.kktp_value : 75;
}

export function getAssessmentConfig(
  db: Database.Database,
  subjectId: string,
  classId: string,
  semesterId: string,
  academicYearId: string
): AssessmentConfig {
  const row = db
    .prepare(
      `SELECT * FROM assessment_configs
       WHERE subject_id = ? AND class_id = ? AND semester_id = ? AND academic_year_id = ?`
    )
    .get(subjectId, classId, semesterId, academicYearId) as any;

  if (!row) {
    return {
      id: `CFG-DEFAULT-${subjectId}-${classId}`,
      subjectId,
      classId,
      semesterId,
      academicYearId,
      weightFormatif: 40,
      weightSumatif: 40,
      weightSas: 20,
      components: DEFAULT_COMPONENTS.map((c) => ({ ...c })),
    };
  }

  let components: ComponentRule[] = DEFAULT_COMPONENTS.map((c) => ({ ...c }));
  try {
    const parsed = JSON.parse(row.components_json);
    if (Array.isArray(parsed) && parsed.length > 0) components = parsed;
  } catch {
    // fallback to defaults
  }

  return {
    id: row.id,
    subjectId: row.subject_id,
    classId: row.class_id,
    semesterId: row.semester_id,
    academicYearId: row.academic_year_id,
    weightFormatif: row.weight_formatif,
    weightSumatif: row.weight_sumatif,
    weightSas: row.weight_sas,
    components,
  };
}

export function getCpsForContext(
  db: Database.Database,
  subjectId: string,
  classId: string,
  semesterId: string,
  academicYearId: string
): CapaianPembelajaran[] {
  const cpRows = db
    .prepare(
      `SELECT * FROM capaian_pembelajaran
       WHERE subject_id = ? AND class_id = ? AND semester_id = ? AND academic_year_id = ?
       ORDER BY code ASC`
    )
    .all(subjectId, classId, semesterId, academicYearId) as any[];

  const mapStmt = db.prepare(`SELECT component_code FROM cp_mappings WHERE cp_id = ?`);

  return cpRows.map((r) => {
    const mapped = (mapStmt.all(r.id) as Array<{ component_code: ComponentCode }>).map(
      (m) => m.component_code
    );
    return {
      id: r.id,
      code: r.code,
      element: r.element,
      competency: r.competency,
      description: r.description,
      indicator: r.indicator,
      subjectId: r.subject_id,
      classId: r.class_id,
      semesterId: r.semester_id,
      academicYearId: r.academic_year_id,
      mappedComponents: mapped,
    };
  });
}

export function recalculateContext(
  db: Database.Database,
  subjectId: string,
  classId: string,
  semesterId: string,
  academicYearId: string
) {
  const config = getAssessmentConfig(db, subjectId, classId, semesterId, academicYearId);
  const kktp = getKktpValue(db, subjectId, classId, semesterId, academicYearId);
  const predicates = getPredicateRules(db);
  const cps = getCpsForContext(db, subjectId, classId, semesterId, academicYearId);
  const enabledCodes = new Set<ComponentCode>(
    config.components.filter((c) => c.enabled).map((c) => c.code)
  );

  const students = db
    .prepare(`SELECT id FROM students WHERE class_id = ? AND is_active = 1`)
    .all(classId) as Array<{ id: string }>;

  const entryRows = db
    .prepare(
      `SELECT student_id, component_code, score FROM grade_entries
       WHERE subject_id = ? AND class_id = ? AND semester_id = ? AND academic_year_id = ?`
    )
    .all(subjectId, classId, semesterId, academicYearId) as Array<{
    student_id: string;
    component_code: ComponentCode;
    score: number | null;
  }>;

  const scoresByStudent = new Map<string, Partial<Record<ComponentCode, number | null>>>();
  for (const e of entryRows) {
    if (!scoresByStudent.has(e.student_id)) scoresByStudent.set(e.student_id, {});
    scoresByStudent.get(e.student_id)![e.component_code] = e.score;
  }

  const now = new Date().toISOString();

  const upsertFinal = db.prepare(
    `INSERT INTO final_grades
      (id, student_id, subject_id, class_id, semester_id, academic_year_id,
       avg_formatif, avg_sumatif, sas_score, final_score, predicate, status, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(student_id, subject_id, class_id, semester_id, academic_year_id)
     DO UPDATE SET
       avg_formatif = excluded.avg_formatif,
       avg_sumatif = excluded.avg_sumatif,
       sas_score = excluded.sas_score,
       final_score = excluded.final_score,
       predicate = excluded.predicate,
       status = excluded.status,
       updated_at = excluded.updated_at`
  );

  const upsertCpAch = db.prepare(
    `INSERT INTO cp_achievements (id, student_id, cp_id, average_score, achieved, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(student_id, cp_id)
     DO UPDATE SET
       average_score = excluded.average_score,
       achieved = excluded.achieved,
       updated_at = excluded.updated_at`
  );

  const getDesc = db.prepare(
    `SELECT id, source_signature, is_edited, status FROM report_descriptions
     WHERE student_id = ? AND subject_id = ? AND class_id = ? AND semester_id = ? AND academic_year_id = ?`
  );
  const markNeedsUpdate = db.prepare(
    `UPDATE report_descriptions SET needs_update = 1, updated_at = ? WHERE id = ?`
  );

  const tx = db.transaction(() => {
    for (const s of students) {
      const scores = scoresByStudent.get(s.id) || {};
      const calc = calculateStudentGrade(scores, config, kktp, predicates);
      upsertFinal.run(
        generateId('NA'),
        s.id,
        subjectId,
        classId,
        semesterId,
        academicYearId,
        calc.avgFormatif,
        calc.avgSumatif,
        calc.sasScore,
        calc.finalScore,
        calc.predicate,
        calc.status,
        now
      );

      // Persist CP achievement analysis
      const achievements = analyzeStudentCpAchievements(scores, cps, kktp, enabledCodes);
      for (const ach of achievements) {
        upsertCpAch.run(
          generateId('CPA'),
          s.id,
          ach.cpId,
          ach.averageScore,
          ach.achieved === null ? null : ach.achieved ? 1 : 0,
          now
        );
      }

      // Flag existing report description if source scores or CPs changed (never overwrite teacher edits!)
      const existingDesc = getDesc.get(s.id, subjectId, classId, semesterId, academicYearId) as
        | { id: string; source_signature: string; is_edited: number; status: string }
        | undefined;
      if (existingDesc) {
        const currentSig = computeCpSourceSignature(scores, cps, kktp);
        if (existingDesc.source_signature && existingDesc.source_signature !== currentSig) {
          markNeedsUpdate.run(now, existingDesc.id);
        }
      }
    }
  });

  tx();
}

export function getGradebookData(
  db: Database.Database,
  subjectId: string,
  classId: string,
  semesterId: string,
  academicYearId: string
) {
  const config = getAssessmentConfig(db, subjectId, classId, semesterId, academicYearId);
  const kktp = getKktpValue(db, subjectId, classId, semesterId, academicYearId);
  const predicates = getPredicateRules(db);
  const cps = getCpsForContext(db, subjectId, classId, semesterId, academicYearId);
  const enabledCodes = new Set<ComponentCode>(
    config.components.filter((c) => c.enabled).map((c) => c.code)
  );

  const semester = db.prepare(`SELECT * FROM semesters WHERE id = ?`).get(semesterId) as any;

  const students = db
    .prepare(
      `SELECT id, nis, nisn, full_name, gender FROM students
       WHERE class_id = ? AND is_active = 1
       ORDER BY LOWER(full_name) ASC`
    )
    .all(classId) as Array<{
    id: string;
    nis: string;
    nisn: string;
    full_name: string;
    gender: 'L' | 'P';
  }>;

  const entryRows = db
    .prepare(
      `SELECT student_id, component_code, score, updated_at FROM grade_entries
       WHERE subject_id = ? AND class_id = ? AND semester_id = ? AND academic_year_id = ?`
    )
    .all(subjectId, classId, semesterId, academicYearId) as Array<{
    student_id: string;
    component_code: ComponentCode;
    score: number | null;
    updated_at: string;
  }>;

  const scoreMap = new Map<string, Record<ComponentCode, number | null>>();
  const updatedMap = new Map<string, string>();
  for (const e of entryRows) {
    if (!scoreMap.has(e.student_id)) {
      const init = {} as Record<ComponentCode, number | null>;
      for (const code of ALL_COMPONENT_CODES) init[code] = null;
      scoreMap.set(e.student_id, init);
    }
    scoreMap.get(e.student_id)![e.component_code] = e.score;
    const prev = updatedMap.get(e.student_id);
    if (!prev || e.updated_at > prev) updatedMap.set(e.student_id, e.updated_at);
  }

  const descRows = db
    .prepare(
      `SELECT * FROM report_descriptions
       WHERE subject_id = ? AND class_id = ? AND semester_id = ? AND academic_year_id = ?`
    )
    .all(subjectId, classId, semesterId, academicYearId) as any[];
  const descMap = new Map<string, ReportDescriptionRecord>();
  for (const d of descRows) {
    descMap.set(d.student_id, {
      id: d.id,
      studentId: d.student_id,
      subjectId: d.subject_id,
      classId: d.class_id,
      semesterId: d.semester_id,
      academicYearId: d.academic_year_id,
      generatedText: d.generated_text,
      finalText: d.final_text,
      status: d.status,
      isEdited: Boolean(d.is_edited),
      needsUpdate: Boolean(d.needs_update),
      sourceSignature: d.source_signature,
      approvedAt: d.approved_at,
      updatedAt: d.updated_at,
    });
  }

  const rows: StudentScoreRow[] = [];
  const cpAnalysisByStudent: Record<string, ReturnType<typeof analyzeStudentCpAchievements>> = {};
  const descriptionsByStudent: Record<string, ReportDescriptionRecord> = {};

  for (const s of students) {
    const emptyScores = {} as Record<ComponentCode, number | null>;
    for (const code of ALL_COMPONENT_CODES) emptyScores[code] = null;
    const scores = scoreMap.get(s.id) || emptyScores;
    const calc = calculateStudentGrade(scores, config, kktp, predicates);

    rows.push({
      studentId: s.id,
      nis: s.nis,
      nisn: s.nisn,
      studentName: s.full_name,
      gender: s.gender,
      scores,
      avgFormatif: calc.avgFormatif,
      avgSumatif: calc.avgSumatif,
      sasScore: calc.sasScore,
      finalScore: calc.finalScore,
      predicate: calc.predicate,
      status: calc.status,
      missingRequired: calc.missingRequired,
      updatedAt: updatedMap.get(s.id) || null,
    });

    cpAnalysisByStudent[s.id] = analyzeStudentCpAchievements(scores, cps, kktp, enabledCodes);

    const existingDesc = descMap.get(s.id);
    const currentSig = computeCpSourceSignature(scores, cps, kktp);
    if (existingDesc) {
      descriptionsByStudent[s.id] = {
        ...existingDesc,
        needsUpdate:
          existingDesc.needsUpdate ||
          (Boolean(existingDesc.sourceSignature) && existingDesc.sourceSignature !== currentSig),
      };
    } else {
      const preview = generateReportDescription(s.id, scores, cps, kktp, enabledCodes);
      descriptionsByStudent[s.id] = {
        studentId: s.id,
        subjectId,
        classId,
        semesterId,
        academicYearId,
        generatedText: preview.text,
        finalText: preview.text,
        status: preview.status,
        isEdited: false,
        needsUpdate: false,
        sourceSignature: preview.sourceSignature,
        approvedAt: null,
        updatedAt: null,
      };
    }
  }

  const history = db
    .prepare(
      `SELECT gh.id, gh.student_id, st.full_name AS student_name, gh.component_code,
              gh.old_value, gh.new_value, gh.changed_by_name, gh.changed_at
       FROM grade_history gh
       JOIN students st ON st.id = gh.student_id
       WHERE gh.subject_id = ? AND gh.class_id = ? AND gh.semester_id = ? AND gh.academic_year_id = ?
       ORDER BY gh.changed_at DESC
       LIMIT 100`
    )
    .all(subjectId, classId, semesterId, academicYearId) as any[];

  return {
    config,
    kktp,
    predicates,
    isGradingOpen: semester ? Boolean(semester.is_grading_open) : true,
    rows,
    cps,
    cpAnalysisByStudent,
    descriptionsByStudent,
    history: history.map((h) => ({
      id: h.id,
      studentId: h.student_id,
      studentName: h.student_name,
      componentCode: h.component_code,
      oldValue: h.old_value,
      newValue: h.new_value,
      changedByName: h.changed_by_name,
      changedAt: h.changed_at,
    })),
  };
}

export function buildLegerForClass(
  db: Database.Database,
  classId: string,
  semesterId: string,
  academicYearId: string
): LegerResponse {
  const clsRow = db.prepare(`SELECT * FROM classes WHERE id = ?`).get(classId) as any;
  const hrRow = db
    .prepare(
      `SELECT ha.teacher_id, t.full_name AS teacher_name
       FROM homeroom_assignments ha
       JOIN teachers t ON t.id = ha.teacher_id
       WHERE ha.class_id = ? AND ha.academic_year_id = ?
       LIMIT 1`
    )
    .get(classId, academicYearId) as any;

  const classRoom: ClassRoom = {
    id: clsRow.id,
    name: clsRow.name,
    gradeLevel: clsRow.grade_level,
    track: clsRow.track,
    homeroomTeacherId: hrRow?.teacher_id || null,
    homeroomTeacherName: hrRow?.teacher_name || null,
  };

  const semRow = db.prepare(`SELECT * FROM semesters WHERE id = ?`).get(semesterId) as any;
  const yearRow = db.prepare(`SELECT * FROM academic_years WHERE id = ?`).get(academicYearId) as any;

  const subjectRows = db
    .prepare(
      `SELECT s.id, s.code, s.name, s.category, s.is_mandatory, s.is_configured
       FROM subjects s
       JOIN subject_classes sc ON sc.subject_id = s.id
       WHERE sc.class_id = ?
       ORDER BY s.name ASC`
    )
    .all(classId) as any[];

  const subjects: Subject[] = subjectRows.map((s) => ({
    id: s.id,
    code: s.code,
    name: s.name,
    category: s.category,
    isMandatory: Boolean(s.is_mandatory),
    classIds: [classId],
    isConfigured: Boolean(s.is_configured),
  }));

  const students = db
    .prepare(
      `SELECT id, nis, nisn, full_name FROM students
       WHERE class_id = ? AND is_active = 1
       ORDER BY LOWER(full_name) ASC`
    )
    .all(classId) as Array<{ id: string; nis: string; nisn: string; full_name: string }>;

  const predicates = getPredicateRules(db);

  // Compute live authoritative scores for every subject in class so leger is always 100% synced
  const subjectCalcMap = new Map<string, Map<string, { finalScore: number | null; status: any; predicate: string; kktp: number }>>();

  for (const subj of subjects) {
    const config = getAssessmentConfig(db, subj.id, classId, semesterId, academicYearId);
    const kktp = getKktpValue(db, subj.id, classId, semesterId, academicYearId);
    const entries = db
      .prepare(
        `SELECT student_id, component_code, score FROM grade_entries
         WHERE subject_id = ? AND class_id = ? AND semester_id = ? AND academic_year_id = ?`
      )
      .all(subj.id, classId, semesterId, academicYearId) as Array<{
      student_id: string;
      component_code: ComponentCode;
      score: number | null;
    }>;

    const byStu = new Map<string, Partial<Record<ComponentCode, number | null>>>();
    for (const e of entries) {
      if (!byStu.has(e.student_id)) byStu.set(e.student_id, {});
      byStu.get(e.student_id)![e.component_code] = e.score;
    }

    const resMap = new Map<string, { finalScore: number | null; status: any; predicate: string; kktp: number }>();
    for (const st of students) {
      const calc = calculateStudentGrade(byStu.get(st.id) || {}, config, kktp, predicates);
      resMap.set(st.id, {
        finalScore: calc.finalScore,
        status: calc.status,
        predicate: calc.predicate,
        kktp,
      });
    }
    subjectCalcMap.set(subj.id, resMap);
  }

  const mandatorySubjects = subjects.filter((s) => s.isMandatory);

  const rows: LegerStudentRow[] = students.map((st) => {
    const subjectScores: LegerStudentRow['subjectScores'] = {};
    const filledMandatoryValues: number[] = [];
    let passingCount = 0;
    let notPassingCount = 0;

    for (const subj of subjects) {
      const info = subjectCalcMap.get(subj.id)!.get(st.id)!;
      subjectScores[subj.id] = info;
      if (info.finalScore !== null) {
        if (subj.isMandatory) filledMandatoryValues.push(info.finalScore);
        if (info.status === 'TUNTAS') passingCount++;
        else if (info.status === 'BELUM TUNTAS') notPassingCount++;
      }
    }

    const allMandatoryComplete =
      mandatorySubjects.length > 0 && filledMandatoryValues.length === mandatorySubjects.length;

    // Empty/incomplete subjects are NEVER counted as 0 in average
    const averageScore =
      filledMandatoryValues.length > 0
        ? round2(filledMandatoryValues.reduce((a, b) => a + b, 0) / filledMandatoryValues.length)
        : null;

    let notes = '';
    if (mandatorySubjects.length === 0) {
      notes = 'Mata pelajaran kelas belum diatur';
    } else if (!allMandatoryComplete) {
      notes = `Belum lengkap (${filledMandatoryValues.length}/${mandatorySubjects.length} mapel)`;
    } else if (notPassingCount > 0) {
      notes = `${notPassingCount} mapel belum tuntas`;
    } else {
      notes = 'Tuntas semua mapel';
    }

    return {
      studentId: st.id,
      nis: st.nis,
      nisn: st.nisn,
      studentName: st.full_name,
      classId: classRoom.id,
      className: classRoom.name,
      subjectScores,
      completedMandatoryCount: filledMandatoryValues.length,
      totalMandatoryCount: mandatorySubjects.length,
      averageScore,
      allMandatoryComplete,
      rank: null,
      rankingStatus: allMandatoryComplete ? 'FINAL' : 'BELUM DAPAT DIPERINGKATKAN',
      passingCount,
      notPassingCount,
      notes,
    };
  });

  // Assign competition ranks ONLY to students with all mandatory subjects complete
  const eligible = rows
    .filter((r) => r.allMandatoryComplete && r.averageScore !== null)
    .sort((a, b) => (b.averageScore ?? 0) - (a.averageScore ?? 0));

  let currentRank = 0;
  let prevAvg: number | null = null;
  eligible.forEach((entry, idx) => {
    if (prevAvg === null || entry.averageScore !== prevAvg) {
      currentRank = idx + 1;
      prevAvg = entry.averageScore;
    }
    entry.rank = currentRank;
  });

  const incompleteStudentCount = rows.filter((r) => !r.allMandatoryComplete).length;
  const isRankingFinal = rows.length > 0 && incompleteStudentCount === 0;

  return {
    classRoom,
    semester: {
      id: semRow.id,
      academicYearId: semRow.academic_year_id,
      name: semRow.name,
      isActive: Boolean(semRow.is_active),
      gradingStartDate: semRow.grading_start_date,
      gradingDeadline: semRow.grading_deadline,
      isGradingOpen: Boolean(semRow.is_grading_open),
    },
    academicYear: {
      id: yearRow.id,
      name: yearRow.name,
      isActive: Boolean(yearRow.is_active),
      startDate: yearRow.start_date,
      endDate: yearRow.end_date,
    },
    subjects,
    rows,
    isRankingFinal,
    incompleteStudentCount,
  };
}

export function buildAll22SheetsPayload(
  db: Database.Database,
  semesterId: string,
  academicYearId: string
): Record<string, Array<Array<string | number>>> {
  const safe = (v: unknown) => (v === null || v === undefined ? '' : String(v));

  const users = db
    .prepare(
      `SELECT id, username, full_name, role, teacher_id, is_active, created_at, last_login_at
       FROM users ORDER BY role, username`
    )
    .all() as any[];

  const teachers = db.prepare(`SELECT * FROM teachers ORDER BY LOWER(full_name) ASC`).all() as any[];
  const students = db
    .prepare(
      `SELECT s.*, c.name AS class_name FROM students s JOIN classes c ON c.id = s.class_id ORDER BY LOWER(s.full_name) ASC, c.name ASC`
    )
    .all() as any[];
  const classes = db.prepare(`SELECT * FROM classes ORDER BY id`).all() as any[];
  const subjects = db.prepare(`SELECT * FROM subjects ORDER BY id`).all() as any[];
  const assignments = db
    .prepare(
      `SELECT ta.*, t.full_name AS teacher_name, s.name AS subject_name, c.name AS class_name
       FROM teaching_assignments ta
       JOIN teachers t ON t.id = ta.teacher_id
       JOIN subjects s ON s.id = ta.subject_id
       JOIN classes c ON c.id = ta.class_id
       ORDER BY c.name, s.name`
    )
    .all() as any[];
  const homerooms = db
    .prepare(
      `SELECT ha.*, t.full_name AS teacher_name, c.name AS class_name
       FROM homeroom_assignments ha
       JOIN teachers t ON t.id = ha.teacher_id
       JOIN classes c ON c.id = ha.class_id
       ORDER BY c.name`
    )
    .all() as any[];

  const formatif = db
    .prepare(`SELECT * FROM grade_entries WHERE component_code LIKE 'F%' ORDER BY updated_at DESC`)
    .all() as any[];
  const sumatif = db
    .prepare(`SELECT * FROM grade_entries WHERE component_code LIKE 'S%' AND component_code != 'SAS' ORDER BY updated_at DESC`)
    .all() as any[];
  const sas = db
    .prepare(`SELECT * FROM grade_entries WHERE component_code = 'SAS' ORDER BY updated_at DESC`)
    .all() as any[];

  const configs = db.prepare(`SELECT * FROM assessment_configs`).all() as any[];
  const cps = db.prepare(`SELECT * FROM capaian_pembelajaran ORDER BY subject_id, code`).all() as any[];
  const cpMaps = db.prepare(`SELECT * FROM cp_mappings`).all() as any[];
  const cpAchs = db.prepare(`SELECT * FROM cp_achievements`).all() as any[];
  const descs = db.prepare(`SELECT * FROM report_descriptions`).all() as any[];
  const kktps = db.prepare(`SELECT * FROM kktp_settings`).all() as any[];
  const finals = db.prepare(`SELECT * FROM final_grades`).all() as any[];
  const years = db.prepare(`SELECT * FROM academic_years`).all() as any[];
  const semesters = db.prepare(`SELECT * FROM semesters`).all() as any[];
  const logs = db
    .prepare(`SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 500`)
    .all() as any[];

  // Build Leger & Peringkat summary rows across all 6 classes
  const legerRows: Array<Array<string | number>> = [
    ['ID_KELAS', 'KELAS', 'ID_MURID', 'NAMA_MURID', 'MAPEL_LENGKAP', 'TOTAL_MAPEL', 'RATA_RATA', 'PERINGKAT', 'STATUS', 'KETERANGAN'],
  ];
  const rankingRows: Array<Array<string | number>> = [
    ['TAHUN_PELAJARAN', 'SEMESTER', 'KELAS', 'PERINGKAT', 'ID_MURID', 'NAMA_MURID', 'RATA_RATA', 'STATUS_PERINGKAT'],
  ];

  for (const cls of classes) {
    const leger = buildLegerForClass(db, cls.id, semesterId, academicYearId);
    for (const r of leger.rows) {
      legerRows.push([
        cls.id,
        cls.name,
        r.studentId,
        r.studentName,
        r.completedMandatoryCount,
        r.totalMandatoryCount,
        r.averageScore ?? '',
        r.rank ?? '',
        r.rankingStatus,
        r.notes,
      ]);
      rankingRows.push([
        leger.academicYear.name,
        leger.semester.name,
        cls.name,
        r.rank ?? '',
        r.studentId,
        r.studentName,
        r.averageScore ?? '',
        r.rankingStatus,
      ]);
    }
  }

  return {
    USERS: [
      ['ID', 'USERNAME', 'NAMA_LENGKAP', 'PERAN', 'ID_GURU', 'AKTIF', 'DIBUAT_PADA', 'LOGIN_TERAKHIR'],
      ...users.map((u) => [u.id, u.username, u.full_name, u.role, safe(u.teacher_id), u.is_active ? 'YA' : 'TIDAK', u.created_at, safe(u.last_login_at)]),
    ],
    GURU: [
      ['ID', 'NAMA_LENGKAP', 'NIP', 'JABATAN', 'KETERANGAN', 'AKTIF'],
      ...teachers.map((t) => [t.id, t.full_name, safe(t.nip), t.position, safe(t.notes), t.is_active ? 'YA' : 'TIDAK']),
    ],
    MURID: [
      ['ID', 'NIS', 'NISN', 'NAMA_LENGKAP', 'JK', 'ID_KELAS', 'KELAS', 'AKTIF'],
      ...students.map((s) => [s.id, safe(s.nis), safe(s.nisn), s.full_name, s.gender, s.class_id, s.class_name, s.is_active ? 'YA' : 'TIDAK']),
    ],
    KELAS: [
      ['ID', 'NAMA_KELAS', 'TINGKAT', 'JURUSAN'],
      ...classes.map((c) => [c.id, c.name, c.grade_level, c.track]),
    ],
    MATA_PELAJARAN: [
      ['ID', 'KODE', 'NAMA_MAPEL', 'KATEGORI', 'WAJIB', 'TERKONFIGURASI'],
      ...subjects.map((s) => [s.id, s.code, s.name, s.category, s.is_mandatory ? 'YA' : 'TIDAK', s.is_configured ? 'YA' : 'BELUM']),
    ],
    PEMBAGIAN_TUGAS: [
      ['ID', 'ID_GURU', 'NAMA_GURU', 'ID_MAPEL', 'MATA_PELAJARAN', 'ID_KELAS', 'KELAS', 'ID_TAHUN_PELAJARAN'],
      ...assignments.map((a) => [a.id, a.teacher_id, a.teacher_name, a.subject_id, a.subject_name, a.class_id, a.class_name, a.academic_year_id]),
    ],
    WALI_KELAS: [
      ['ID', 'ID_GURU', 'NAMA_GURU', 'ID_KELAS', 'KELAS', 'ID_TAHUN_PELAJARAN'],
      ...homerooms.map((h) => [h.id, h.teacher_id, h.teacher_name, h.class_id, h.class_name, h.academic_year_id]),
    ],
    NILAI_FORMATIF: [
      ['ID', 'ID_MURID', 'ID_MAPEL', 'ID_KELAS', 'ID_SEMESTER', 'ID_TAHUN', 'KOMPONEN', 'NILAI', 'DIPERBARUI'],
      ...formatif.map((f) => [f.id, f.student_id, f.subject_id, f.class_id, f.semester_id, f.academic_year_id, f.component_code, f.score ?? '', f.updated_at]),
    ],
    NILAI_SUMATIF: [
      ['ID', 'ID_MURID', 'ID_MAPEL', 'ID_KELAS', 'ID_SEMESTER', 'ID_TAHUN', 'KOMPONEN', 'NILAI', 'DIPERBARUI'],
      ...sumatif.map((s) => [s.id, s.student_id, s.subject_id, s.class_id, s.semester_id, s.academic_year_id, s.component_code, s.score ?? '', s.updated_at]),
    ],
    NILAI_SAS: [
      ['ID', 'ID_MURID', 'ID_MAPEL', 'ID_KELAS', 'ID_SEMESTER', 'ID_TAHUN', 'NILAI_SAS', 'DIPERBARUI'],
      ...sas.map((s) => [s.id, s.student_id, s.subject_id, s.class_id, s.semester_id, s.academic_year_id, s.score ?? '', s.updated_at]),
    ],
    KOMPONEN_PENILAIAN: [
      ['ID', 'ID_MAPEL', 'ID_KELAS', 'ID_SEMESTER', 'ID_TAHUN', 'BOBOT_F', 'BOBOT_S', 'BOBOT_SAS', 'KOMPONEN_JSON'],
      ...configs.map((c) => [c.id, c.subject_id, c.class_id, c.semester_id, c.academic_year_id, c.weight_formatif, c.weight_sumatif, c.weight_sas, c.components_json]),
    ],
    CAPAIAN_PEMBELAJARAN: [
      ['ID', 'KODE_CP', 'ELEMEN', 'KOMPETENSI', 'DESKRIPSI_CP', 'INDIKATOR', 'ID_MAPEL', 'ID_KELAS', 'ID_SEMESTER', 'ID_TAHUN'],
      ...cps.map((cp) => [cp.id, cp.code, cp.element, cp.competency, cp.description, cp.indicator, cp.subject_id, cp.class_id, cp.semester_id, cp.academic_year_id]),
    ],
    PEMETAAN_CP: [
      ['ID', 'ID_CP', 'KOMPONEN_ASESMEN'],
      ...cpMaps.map((m) => [m.id, m.cp_id, m.component_code]),
    ],
    HASIL_KETERCAPAIAN_CP: [
      ['ID', 'ID_MURID', 'ID_CP', 'RATA_RATA_CP', 'TERCAPAI', 'DIPERBARUI'],
      ...cpAchs.map((a) => [a.id, a.student_id, a.cp_id, a.average_score ?? '', a.achieved === null ? '' : a.achieved ? 'YA' : 'BELUM', a.updated_at]),
    ],
    DESKRIPSI_RAPOR: [
      ['ID', 'ID_MURID', 'ID_MAPEL', 'ID_KELAS', 'ID_SEMESTER', 'ID_TAHUN', 'DESKRIPSI_FINAL', 'STATUS', 'DISETUJUI_PADA', 'DIPERBARUI'],
      ...descs.map((d) => [d.id, d.student_id, d.subject_id, d.class_id, d.semester_id, d.academic_year_id, d.final_text, d.status, safe(d.approved_at), d.updated_at]),
    ],
    KKTP: [
      ['ID', 'ID_MAPEL', 'ID_KELAS', 'ID_SEMESTER', 'ID_TAHUN', 'NILAI_KKTP'],
      ...kktps.map((k) => [k.id, k.subject_id, k.class_id, k.semester_id, k.academic_year_id, k.kktp_value]),
    ],
    NILAI_AKHIR: [
      ['ID', 'ID_MURID', 'ID_MAPEL', 'ID_KELAS', 'ID_SEMESTER', 'ID_TAHUN', 'RATA_F', 'RATA_S', 'SAS', 'NILAI_AKHIR', 'PREDIKAT', 'STATUS', 'DIPERBARUI'],
      ...finals.map((f) => [f.id, f.student_id, f.subject_id, f.class_id, f.semester_id, f.academic_year_id, f.avg_formatif ?? '', f.avg_sumatif ?? '', f.sas_score ?? '', f.final_score ?? '', f.predicate, f.status, f.updated_at]),
    ],
    LEGER: legerRows,
    PERINGKAT: rankingRows,
    TAHUN_PELAJARAN: [
      ['ID', 'TAHUN_PELAJARAN', 'AKTIF', 'TANGGAL_MULAI', 'TANGGAL_SELESAI'],
      ...years.map((y) => [y.id, y.name, y.is_active ? 'YA' : 'TIDAK', y.start_date, y.end_date]),
    ],
    SEMESTER: [
      ['ID', 'ID_TAHUN', 'SEMESTER', 'AKTIF', 'MULAI_PENILAIAN', 'BATAS_PENILAIAN', 'STATUS_BUKA'],
      ...semesters.map((s) => [s.id, s.academic_year_id, s.name, s.is_active ? 'YA' : 'TIDAK', s.grading_start_date, s.grading_deadline, s.is_grading_open ? 'BUKA' : 'TUTUP']),
    ],
    LOG_AKTIVITAS: [
      ['ID', 'USERNAME', 'NAMA', 'PERAN', 'AKSI', 'ENTITAS', 'ID_ENTITAS', 'DETAIL', 'NILAI_LAMA', 'NILAI_BARU', 'WAKTU'],
      ...logs.map((l) => [l.id, l.username, l.user_full_name, l.role, l.action, l.entity_type, l.entity_id, l.detail, safe(l.old_value), safe(l.new_value), l.created_at]),
    ],
  };
}
