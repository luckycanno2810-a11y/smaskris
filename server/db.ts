import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { hashPassword } from './auth.ts';
import { DEFAULT_PREDICATES } from '../src/lib/grading.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'siakad.db');

export const DEFAULT_SCHOOL_LOGO = '/src/assets/images/school_emblem_amahai_1796972273000.jpg';

export function getDbPath(): string {
  return DB_PATH;
}

export function initDatabase(): Database.Database {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS school_settings (
      id TEXT PRIMARY KEY,
      school_name TEXT NOT NULL,
      app_name TEXT NOT NULL,
      address TEXT NOT NULL,
      location TEXT NOT NULL,
      principal_name TEXT NOT NULL,
      principal_nip TEXT NOT NULL DEFAULT '',
      npsn TEXT NOT NULL DEFAULT '',
      document_code TEXT NOT NULL DEFAULT 'SIAKAD-SMASKA',
      document_city TEXT NOT NULL DEFAULT 'Amahai',
      report_date TEXT NOT NULL DEFAULT '',
      logo_url TEXT NOT NULL,
      active_academic_year_id TEXT NOT NULL,
      active_semester_id TEXT NOT NULL,
      google_sheet_id TEXT NOT NULL DEFAULT '',
      google_sheet_url TEXT NOT NULL DEFAULT '',
      last_synced_at TEXT
    );

    CREATE TABLE IF NOT EXISTS academic_years (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      is_active INTEGER NOT NULL DEFAULT 0,
      start_date TEXT NOT NULL DEFAULT '',
      end_date TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS semesters (
      id TEXT PRIMARY KEY,
      academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
      name TEXT NOT NULL CHECK(name IN ('Ganjil', 'Genap')),
      is_active INTEGER NOT NULL DEFAULT 0,
      grading_start_date TEXT NOT NULL DEFAULT '',
      grading_deadline TEXT NOT NULL DEFAULT '',
      is_grading_open INTEGER NOT NULL DEFAULT 1,
      UNIQUE(academic_year_id, name)
    );

    CREATE TABLE IF NOT EXISTS classes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      grade_level TEXT NOT NULL CHECK(grade_level IN ('X', 'XI', 'XII')),
      track TEXT NOT NULL DEFAULT 'Umum'
    );

    CREATE TABLE IF NOT EXISTS teachers (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      nip TEXT NOT NULL DEFAULT '',
      position TEXT NOT NULL DEFAULT 'Guru Mata Pelajaran',
      notes TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'kepala_sekolah', 'guru', 'wali_kelas')),
      teacher_id TEXT REFERENCES teachers(id) ON DELETE SET NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      must_change_password INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS students (
      id TEXT PRIMARY KEY,
      nis TEXT NOT NULL DEFAULT '',
      nisn TEXT NOT NULL DEFAULT '',
      full_name TEXT NOT NULL,
      gender TEXT NOT NULL DEFAULT 'L' CHECK(gender IN ('L', 'P')),
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL DEFAULT 'Umum',
      is_mandatory INTEGER NOT NULL DEFAULT 1,
      is_configured INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS subject_classes (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      UNIQUE(subject_id, class_id)
    );

    CREATE TABLE IF NOT EXISTS teaching_assignments (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
      subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
      UNIQUE(teacher_id, subject_id, class_id, academic_year_id)
    );

    CREATE TABLE IF NOT EXISTS homeroom_assignments (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
      UNIQUE(class_id, academic_year_id)
    );

    CREATE TABLE IF NOT EXISTS assessment_configs (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
      weight_formatif REAL NOT NULL DEFAULT 40,
      weight_sumatif REAL NOT NULL DEFAULT 40,
      weight_sas REAL NOT NULL DEFAULT 20,
      components_json TEXT NOT NULL,
      UNIQUE(subject_id, class_id, semester_id, academic_year_id)
    );

    CREATE TABLE IF NOT EXISTS grade_entries (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
      component_code TEXT NOT NULL,
      score REAL,
      updated_by TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(student_id, subject_id, class_id, semester_id, academic_year_id, component_code)
    );

    CREATE TABLE IF NOT EXISTS grade_history (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
      component_code TEXT NOT NULL,
      old_value REAL,
      new_value REAL,
      changed_by_id TEXT,
      changed_by_name TEXT NOT NULL,
      changed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS final_grades (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
      avg_formatif REAL,
      avg_sumatif REAL,
      sas_score REAL,
      final_score REAL,
      predicate TEXT NOT NULL DEFAULT '—',
      status TEXT NOT NULL DEFAULT 'BELUM DIINPUT',
      updated_at TEXT NOT NULL,
      UNIQUE(student_id, subject_id, class_id, semester_id, academic_year_id)
    );

    CREATE TABLE IF NOT EXISTS capaian_pembelajaran (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      element TEXT NOT NULL DEFAULT '',
      competency TEXT NOT NULL,
      description TEXT NOT NULL,
      indicator TEXT NOT NULL DEFAULT '',
      subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS cp_mappings (
      id TEXT PRIMARY KEY,
      cp_id TEXT NOT NULL REFERENCES capaian_pembelajaran(id) ON DELETE CASCADE,
      component_code TEXT NOT NULL,
      UNIQUE(cp_id, component_code)
    );

    CREATE TABLE IF NOT EXISTS cp_achievements (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      cp_id TEXT NOT NULL REFERENCES capaian_pembelajaran(id) ON DELETE CASCADE,
      average_score REAL,
      achieved INTEGER,
      updated_at TEXT NOT NULL,
      UNIQUE(student_id, cp_id)
    );

    CREATE TABLE IF NOT EXISTS report_descriptions (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
      generated_text TEXT NOT NULL DEFAULT '',
      final_text TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'DATA CAPAIAN BELUM LENGKAP',
      is_edited INTEGER NOT NULL DEFAULT 0,
      needs_update INTEGER NOT NULL DEFAULT 0,
      source_signature TEXT NOT NULL DEFAULT '',
      approved_at TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(student_id, subject_id, class_id, semester_id, academic_year_id)
    );

    CREATE TABLE IF NOT EXISTS kktp_settings (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
      kktp_value REAL NOT NULL DEFAULT 75,
      UNIQUE(subject_id, class_id, semester_id, academic_year_id)
    );

    CREATE TABLE IF NOT EXISTS predicate_rules (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      min_score REAL NOT NULL,
      max_score REAL NOT NULL,
      sort_order INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS homeroom_notes (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
      note TEXT NOT NULL DEFAULT '',
      attendance_sick INTEGER NOT NULL DEFAULT 0,
      attendance_permit INTEGER NOT NULL DEFAULT 0,
      attendance_absent INTEGER NOT NULL DEFAULT 0,
      UNIQUE(student_id, class_id, semester_id, academic_year_id)
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      username TEXT NOT NULL,
      user_full_name TEXT NOT NULL,
      role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL,
      old_value TEXT,
      new_value TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS class_schedules (
      id TEXT PRIMARY KEY,
      academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
      semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      day_of_week INTEGER NOT NULL CHECK(day_of_week BETWEEN 1 AND 6),
      period_number INTEGER NOT NULL CHECK(period_number BETWEEN 1 AND 12),
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
      room TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS teaching_journals (
      id TEXT PRIMARY KEY,
      academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
      semester_id TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      journal_date TEXT NOT NULL,
      day_of_week INTEGER NOT NULL CHECK(day_of_week BETWEEN 1 AND 7),
      period_label TEXT NOT NULL DEFAULT '',
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
      schedule_id TEXT REFERENCES class_schedules(id) ON DELETE SET NULL,
      topic TEXT NOT NULL,
      activities TEXT NOT NULL DEFAULT '',
      present_count INTEGER NOT NULL DEFAULT 0,
      sick_count INTEGER NOT NULL DEFAULT 0,
      permit_count INTEGER NOT NULL DEFAULT 0,
      absent_count INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS journal_attendances (
      id TEXT PRIMARY KEY,
      journal_id TEXT NOT NULL REFERENCES teaching_journals(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK(status IN ('H', 'S', 'I', 'A')),
      UNIQUE(journal_id, student_id)
    );
  `);

  seedOfficialDataIfEmpty(db);
  seedOfficialStudentsIfMissing(db);
  seedInitialSchedulesIfEmpty(db);
  return db;
}

function seedOfficialDataIfEmpty(db: Database.Database) {
  const settingsCount = (
    db.prepare(`SELECT COUNT(*) AS cnt FROM school_settings`).get() as { cnt: number }
  ).cnt;

  if (settingsCount > 0) return;

  const seedTx = db.transaction(() => {
    // 1. Academic Year & Semesters
    const yearId = 'TA-2025-2026';
    const semGanjilId = 'SEM-2025-1';
    const semGenapId = 'SEM-2025-2';

    db.prepare(
      `INSERT INTO academic_years (id, name, is_active, start_date, end_date)
       VALUES (?, ?, 1, ?, ?)`
    ).run(yearId, '2025/2026', '2025-07-14', '2026-06-20');

    db.prepare(
      `INSERT INTO semesters (id, academic_year_id, name, is_active, grading_start_date, grading_deadline, is_grading_open)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(semGanjilId, yearId, 'Ganjil', 1, '2025-07-14', '2025-12-20', 1);

    db.prepare(
      `INSERT INTO semesters (id, academic_year_id, name, is_active, grading_start_date, grading_deadline, is_grading_open)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(semGenapId, yearId, 'Genap', 0, '2026-01-05', '2026-06-20', 1);

    // 2. School Settings (Official Identity)
    db.prepare(
      `INSERT INTO school_settings
       (id, school_name, app_name, address, location, principal_name, principal_nip, npsn, document_code, document_city, report_date, logo_url, active_academic_year_id, active_semester_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'SCHOOL-MAIN',
      'SMAS KRISTEN AMAHAI',
      'SISTEM INFORMASI AKADEMIK SMAS KRISTEN AMAHAI',
      'Amahai, Kecamatan Amahai, Kabupaten Maluku Tengah, Provinsi Maluku',
      'Amahai, Maluku Tengah, Maluku',
      'JACOBA N. PASANEA, S.Pd.,Gr',
      '',
      '',
      'SMASKA/AKD',
      'Haruru',
      '20 Desember 2025',
      DEFAULT_SCHOOL_LOGO,
      yearId,
      semGanjilId
    );

    // 3. Six Official Classes
    const classes: Array<[string, string, 'X' | 'XI' | 'XII', string]> = [
      ['KLS-X1', 'X-1', 'X', 'Fase E'],
      ['KLS-X2', 'X-2', 'X', 'Fase E'],
      ['KLS-XIIPA', 'XI-IPA', 'XI', 'IPA'],
      ['KLS-XIIPS', 'XI-IPS', 'XI', 'IPS'],
      ['KLS-XIII-IPA', 'XII-IPA', 'XII', 'IPA'],
      ['KLS-XIII-IPS', 'XII-IPS', 'XII', 'IPS'],
    ];
    const insertClass = db.prepare(
      `INSERT INTO classes (id, name, grade_level, track) VALUES (?, ?, ?, ?)`
    );
    for (const c of classes) insertClass.run(...c);

    const ALL_CLASSES = ['KLS-X1', 'KLS-X2', 'KLS-XIIPA', 'KLS-XIIPS', 'KLS-XIII-IPA', 'KLS-XIII-IPS'];
    const IPA_CLASSES = ['KLS-X1', 'KLS-X2', 'KLS-XIIPA', 'KLS-XIII-IPA'];
    const IPS_CLASSES = ['KLS-X1', 'KLS-X2', 'KLS-XIIPS', 'KLS-XIII-IPS'];

    // 4. Twenty Official Subjects + Exact Class Assignments
    const subjects: Array<{
      id: string;
      code: string;
      name: string;
      category: string;
      isMandatory: number;
      isConfigured: number;
      classes: string[];
    }> = [
      { id: 'MP-PAK', code: 'PAK', name: 'Pendidikan Agama Kristen (PAK)', category: 'Wajib', isMandatory: 1, isConfigured: 1, classes: ALL_CLASSES },
      { id: 'MP-PKN', code: 'PKN', name: 'Pendidikan Pancasila (PKN)', category: 'Wajib', isMandatory: 1, isConfigured: 1, classes: ALL_CLASSES },
      { id: 'MP-BIN', code: 'BIN', name: 'Bahasa Indonesia', category: 'Wajib', isMandatory: 1, isConfigured: 1, classes: ALL_CLASSES },
      { id: 'MP-BIG', code: 'BIG', name: 'Bahasa Inggris', category: 'Wajib', isMandatory: 1, isConfigured: 1, classes: ALL_CLASSES },
      { id: 'MP-MTK', code: 'MTK', name: 'Matematika', category: 'Wajib', isMandatory: 1, isConfigured: 1, classes: ALL_CLASSES },
      { id: 'MP-MTKL', code: 'MTK-TL', name: 'Matematika Tingkat Lanjut', category: 'Pilihan IPA', isMandatory: 1, isConfigured: 1, classes: ['KLS-XIIPA', 'KLS-XIII-IPA'] },
      { id: 'MP-BIO', code: 'BIO', name: 'Biologi', category: 'IPA', isMandatory: 1, isConfigured: 1, classes: IPA_CLASSES },
      { id: 'MP-FIS', code: 'FIS', name: 'Fisika', category: 'IPA', isMandatory: 1, isConfigured: 1, classes: IPA_CLASSES },
      { id: 'MP-KIM', code: 'KIM', name: 'Kimia', category: 'IPA', isMandatory: 1, isConfigured: 0, classes: [] }, // Belum ditentukan secara lengkap — diatur admin
      { id: 'MP-EKO', code: 'EKO', name: 'Ekonomi', category: 'IPS', isMandatory: 1, isConfigured: 0, classes: [] }, // Belum ditentukan secara lengkap — diatur admin
      { id: 'MP-SOS', code: 'SOS', name: 'Sosiologi', category: 'IPS', isMandatory: 1, isConfigured: 1, classes: IPS_CLASSES },
      { id: 'MP-GEO', code: 'GEO', name: 'Geografi', category: 'IPS', isMandatory: 1, isConfigured: 1, classes: IPS_CLASSES },
      { id: 'MP-SEJ', code: 'SEJ', name: 'Sejarah Indonesia', category: 'Wajib', isMandatory: 1, isConfigured: 1, classes: ALL_CLASSES },
      { id: 'MP-SEJL', code: 'SEJ-TL', name: 'Sejarah Tingkat Lanjut', category: 'Pilihan IPS', isMandatory: 1, isConfigured: 1, classes: ['KLS-XIIPS', 'KLS-XIII-IPS'] },
      { id: 'MP-INF', code: 'INF', name: 'Informatika', category: 'Wajib', isMandatory: 1, isConfigured: 1, classes: ALL_CLASSES },
      { id: 'MP-PJOK', code: 'PJOK', name: 'PJOK', category: 'Wajib', isMandatory: 1, isConfigured: 1, classes: ALL_CLASSES },
      { id: 'MP-SMUS', code: 'SMUS', name: 'Seni Musik', category: 'Seni', isMandatory: 1, isConfigured: 1, classes: ['KLS-X1', 'KLS-X2', 'KLS-XIII-IPA', 'KLS-XIII-IPS'] },
      { id: 'MP-STAR', code: 'STAR', name: 'Seni Tari', category: 'Seni', isMandatory: 1, isConfigured: 1, classes: ['KLS-XIIPA', 'KLS-XIIPS'] },
      { id: 'MP-MULOK', code: 'MULOK', name: 'Muatan Lokal', category: 'Muatan Lokal', isMandatory: 1, isConfigured: 0, classes: [] }, // Diatur admin
      { id: 'MP-PDIRI', code: 'PDIRI', name: 'Pengembangan Diri', category: 'Pengembangan', isMandatory: 1, isConfigured: 1, classes: ALL_CLASSES },
    ];

    const insertSubject = db.prepare(
      `INSERT INTO subjects (id, code, name, category, is_mandatory, is_configured) VALUES (?, ?, ?, ?, ?, ?)`
    );
    const insertSubjectClass = db.prepare(
      `INSERT INTO subject_classes (id, subject_id, class_id) VALUES (?, ?, ?)`
    );

    for (const s of subjects) {
      insertSubject.run(s.id, s.code, s.name, s.category, s.isMandatory, s.isConfigured);
      for (const cid of s.classes) {
        insertSubjectClass.run(`SC-${s.code}-${cid}`, s.id, cid);
      }
    }

    // 5. Twenty Official Teachers (Verbatim)
    const teachers: Array<[string, string, string, string]> = [
      ['GURU-01', 'JACOBA N. PASANEA, S.Pd.,Gr.', 'Kepala Sekolah', 'Kepala Sekolah SMAS Kristen Amahai'],
      ['GURU-02', 'Maria Adelaida Wattimena, S.S', 'Guru Mata Pelajaran', 'Bahasa Inggris'],
      ['GURU-03', 'J. Hitijahubessy, S.Pd', 'Guru Mata Pelajaran', 'Biologi kelas X'],
      ['GURU-04', 'I. Tomasoa, S.Pd', 'Guru Mata Pelajaran', 'Biologi kelas XI-IPA'],
      ['GURU-05', 'T. Telussa, S.Si', 'Guru Mata Pelajaran', 'Biologi kelas XII-IPA'],
      ['GURU-06', 'M. Kapitan, S.Pd.,Gr', 'Guru Mata Pelajaran', 'Bahasa Indonesia'],
      ['GURU-07', 'M. Polnaya, S.Pd.,Gr', 'Guru Mata Pelajaran', 'Matematika dan Matematika Tingkat Lanjut'],
      ['GURU-08', 'M. Sahetapy, S.Pd', 'Wali Kelas & Guru Mapel', 'Wali kelas XI-IPA, Informatika kelas X, dan Fisika XI-IPA'],
      ['GURU-09', 'M. Sopacuaperu, S.Pd', 'Guru Mata Pelajaran', 'Pengembangan Diri dan Seni Musik'],
      ['GURU-10', 'L. Elly, S.Pd', 'Wali Kelas & Guru Mapel', 'Wali kelas XII dan Sejarah Indonesia kelas X'],
      ['GURU-11', 'D. Waelaruno, S.Pd', 'Wali Kelas & Guru Mapel', 'Wali kelas XI-IPS, Sejarah Indonesia kelas XI, dan Sejarah Tingkat Lanjut XI-IPS'],
      ['GURU-12', 'J. Rumlus, S.Pd', 'Guru Mata Pelajaran', 'Fisika kelas X'],
      ['GURU-13', 'L. M. Wacanno, S.Pd.Gr', 'Guru Mata Pelajaran', 'Informatika kelas XI dan XII serta Fisika XII-IPA'],
      ['GURU-14', 'H. Werinussa, S.Pd.Gr', 'Guru Mata Pelajaran', 'Kimia (kelas diatur administrator)'],
      ['GURU-15', 'H. Mainassy, SE', 'Guru Mata Pelajaran', 'Ekonomi (kelas diatur administrator)'],
      ['GURU-16', 'H. M. Mainassy, S.Pd', 'Wali Kelas & Guru Mapel', 'Wali kelas X-2 dan PJOK'],
      ['GURU-17', 'Paula P. Sohilait, S.P.W.K', 'Guru Mata Pelajaran', 'Geografi XII'],
      ['GURU-18', 'K. Batlajery, S.Si.Teol', 'Guru Mata Pelajaran', 'Seni Tari dan PAK semua kelas'],
      ['GURU-19', 'F. Amarduan, S.Pd', 'Guru Mata Pelajaran', 'Sosiologi semua kelas'],
      ['GURU-20', 'V. Leunufna, S.Pd', 'Wali Kelas & Guru Mapel', 'Wali kelas X-1, PKN X, Sejarah Indonesia XII, dan Sejarah Tingkat Lanjut XII-IPS'],
    ];

    const insertTeacher = db.prepare(
      `INSERT INTO teachers (id, full_name, nip, position, notes, is_active) VALUES (?, ?, '', ?, ?, 1)`
    );
    for (const t of teachers) insertTeacher.run(...t);

    // 6. Official Teaching Assignments (Strict match to section 4)
    const assignments: Array<[string, string, string[]]> = [
      ['GURU-02', 'MP-BIG', ALL_CLASSES],
      ['GURU-03', 'MP-BIO', ['KLS-X1', 'KLS-X2']],
      ['GURU-04', 'MP-BIO', ['KLS-XIIPA']],
      ['GURU-05', 'MP-BIO', ['KLS-XIII-IPA']],
      ['GURU-06', 'MP-BIN', ALL_CLASSES],
      ['GURU-07', 'MP-MTK', ALL_CLASSES],
      ['GURU-07', 'MP-MTKL', ['KLS-XIIPA', 'KLS-XIII-IPA']],
      ['GURU-08', 'MP-INF', ['KLS-X1', 'KLS-X2']],
      ['GURU-08', 'MP-FIS', ['KLS-XIIPA']],
      ['GURU-09', 'MP-PDIRI', ALL_CLASSES],
      ['GURU-09', 'MP-SMUS', ['KLS-X1', 'KLS-X2', 'KLS-XIII-IPA', 'KLS-XIII-IPS']],
      ['GURU-10', 'MP-SEJ', ['KLS-X1', 'KLS-X2']],
      ['GURU-11', 'MP-SEJ', ['KLS-XIIPA', 'KLS-XIIPS']],
      ['GURU-11', 'MP-SEJL', ['KLS-XIIPS']],
      ['GURU-12', 'MP-FIS', ['KLS-X1', 'KLS-X2']],
      ['GURU-13', 'MP-INF', ['KLS-XIIPA', 'KLS-XIIPS', 'KLS-XIII-IPA', 'KLS-XIII-IPS']],
      ['GURU-13', 'MP-FIS', ['KLS-XIII-IPA']],
      ['GURU-16', 'MP-PJOK', ALL_CLASSES],
      ['GURU-17', 'MP-GEO', ['KLS-XIII-IPS']],
      ['GURU-18', 'MP-STAR', ['KLS-XIIPA', 'KLS-XIIPS']],
      ['GURU-18', 'MP-PAK', ALL_CLASSES],
      ['GURU-19', 'MP-SOS', IPS_CLASSES],
      ['GURU-20', 'MP-PKN', ['KLS-X1', 'KLS-X2']],
      ['GURU-20', 'MP-SEJ', ['KLS-XIII-IPA', 'KLS-XIII-IPS']],
      ['GURU-20', 'MP-SEJL', ['KLS-XIII-IPS']],
    ];

    const insertAssign = db.prepare(
      `INSERT INTO teaching_assignments (id, teacher_id, subject_id, class_id, academic_year_id) VALUES (?, ?, ?, ?, ?)`
    );
    let assignIdx = 1;
    for (const [teacherId, subjectId, classIds] of assignments) {
      for (const classId of classIds) {
        insertAssign.run(`TA-${String(assignIdx++).padStart(3, '0')}`, teacherId, subjectId, classId, yearId);
      }
    }

    // 7. Official Homeroom Assignments
    const homerooms: Array<[string, string, string]> = [
      ['HR-X1', 'GURU-20', 'KLS-X1'],      // V. Leunufna, S.Pd — Wali kelas X-1
      ['HR-X2', 'GURU-16', 'KLS-X2'],      // H. M. Mainassy, S.Pd — Wali kelas X-2
      ['HR-XIIPA', 'GURU-08', 'KLS-XIIPA'], // M. Sahetapy, S.Pd — Wali kelas XI-IPA
      ['HR-XIIPS', 'GURU-11', 'KLS-XIIPS'], // D. Waelaruno, S.Pd — Wali kelas XI-IPS
      ['HR-XIII-IPA', 'GURU-10', 'KLS-XIII-IPA'], // L. Elly, S.Pd — Wali kelas XII (XII-IPS dapat diatur admin)
    ];
    const insertHr = db.prepare(
      `INSERT INTO homeroom_assignments (id, teacher_id, class_id, academic_year_id) VALUES (?, ?, ?, ?)`
    );
    for (const [id, tid, cid] of homerooms) {
      insertHr.run(id, tid, cid, yearId);
    }

    // 8. Default Predicate Rules (Editable by Admin)
    const insertPred = db.prepare(
      `INSERT INTO predicate_rules (id, label, min_score, max_score, sort_order) VALUES (?, ?, ?, ?, ?)`
    );
    for (const p of DEFAULT_PREDICATES) {
      insertPred.run(p.id, p.label, p.minScore, p.maxScore, p.sortOrder);
    }

    // 9. Initial Administrator Account (admin / 123, hashed with scrypt)
    const initialAdminPassword = process.env.ADMIN_INITIAL_PASSWORD || '123';
    db.prepare(
      `INSERT INTO users (id, username, password_hash, full_name, role, teacher_id, is_active, must_change_password, created_at)
       VALUES (?, ?, ?, ?, 'admin', NULL, 1, 0, ?)`
    ).run(
      'USR-ADMIN',
      'admin',
      hashPassword(initialAdminPassword),
      'Administrator SIAKAD',
      new Date().toISOString()
    );

    // Note: Capaian Pembelajaran (CP) is intentionally NOT seeded with fictional data
    // per official school policy; official student roster is loaded via seedOfficialStudentsIfMissing().
  });

  seedTx();
}

function seedOfficialStudentsIfMissing(db: Database.Database) {
  const officialStudents: Array<[string, string, 'L' | 'P', string]> = [
    // KELAS X-1 (12 murid)
    ['MRD-X1-01', 'ALIA LATULEKAL', 'P', 'KLS-X1'],
    ['MRD-X1-02', 'ARMITA MAREWANE', 'P', 'KLS-X1'],
    ['MRD-X1-03', 'CALVIN LESSA', 'L', 'KLS-X1'],
    ['MRD-X1-04', 'GIZELA AHWALAM', 'P', 'KLS-X1'],
    ['MRD-X1-05', 'GRACIA HAKAPAA', 'P', 'KLS-X1'],
    ['MRD-X1-06', 'HELENA REMONNA', 'P', 'KLS-X1'],
    ['MRD-X1-07', 'JOHAN LESIELA', 'L', 'KLS-X1'],
    ['MRD-X1-08', 'JOLVA BERASA', 'P', 'KLS-X1'],
    ['MRD-X1-09', 'MARCHEL KAPITAN', 'L', 'KLS-X1'],
    ['MRD-X1-10', 'REYNALDI HEHANUSSA', 'L', 'KLS-X1'],
    ['MRD-X1-11', 'STILEN WATTIMURY', 'P', 'KLS-X1'],
    ['MRD-X1-12', 'TASYA AMARMOLLO', 'P', 'KLS-X1'],

    // KELAS X-2 (12 murid)
    ['MRD-X2-01', 'AMELIA KABRAHANUBUN', 'P', 'KLS-X2'],
    ['MRD-X2-02', 'GERALDINE SIAUTA', 'P', 'KLS-X2'],
    ['MRD-X2-03', 'GIOVHANY KUBELA', 'L', 'KLS-X2'],
    ['MRD-X2-04', 'HENI LATUL', 'P', 'KLS-X2'],
    ['MRD-X2-05', 'JOHAN SARKOL', 'L', 'KLS-X2'],
    ['MRD-X2-06', 'KEZIA TELAPARY', 'P', 'KLS-X2'],
    ['MRD-X2-07', 'KRELVI MAITIMU', 'L', 'KLS-X2'],
    ['MRD-X2-08', 'LAURA HEHANUSSA', 'P', 'KLS-X2'],
    ['MRD-X2-09', 'MELIANOY STEPY SOUISA', 'P', 'KLS-X2'],
    ['MRD-X2-10', 'NOVEARGOLA RUMAINAL', 'P', 'KLS-X2'],
    ['MRD-X2-11', 'REGITA SALAKAY', 'P', 'KLS-X2'],
    ['MRD-X2-12', 'YOMIMA URIMALE', 'P', 'KLS-X2'],

    // KELAS XI-IPA (16 murid)
    ['MRD-XIIPA-01', 'ANGGUN SAMALELAWY', 'P', 'KLS-XIIPA'],
    ['MRD-XIIPA-02', 'ARON HEHAKAYA', 'L', 'KLS-XIIPA'],
    ['MRD-XIIPA-03', 'CLARA WAELARUNO', 'P', 'KLS-XIIPA'],
    ['MRD-XIIPA-04', 'DALTON MAOLLO', 'L', 'KLS-XIIPA'],
    ['MRD-XIIPA-05', 'EDOWARD BEHUKU', 'L', 'KLS-XIIPA'],
    ['MRD-XIIPA-06', 'FERNANDA NANLOHY', 'P', 'KLS-XIIPA'],
    ['MRD-XIIPA-07', 'GEORGE MALUTA', 'L', 'KLS-XIIPA'],
    ['MRD-XIIPA-08', 'MARSYE HAKAPAA', 'P', 'KLS-XIIPA'],
    ['MRD-XIIPA-09', 'POILAMA WALEURU', 'P', 'KLS-XIIPA'],
    ['MRD-XIIPA-10', 'PRIZHIELLYA SIAHYA', 'P', 'KLS-XIIPA'],
    ['MRD-XIIPA-11', 'SAMUEL G SOPAHELUWAKAN', 'L', 'KLS-XIIPA'],
    ['MRD-XIIPA-12', 'SICILIA LATUILE', 'P', 'KLS-XIIPA'],
    ['MRD-XIIPA-13', 'SINDY REHENA', 'P', 'KLS-XIIPA'],
    ['MRD-XIIPA-14', 'STIEN LEKIPIOUW', 'P', 'KLS-XIIPA'],
    ['MRD-XIIPA-15', 'YAKOB MATAYANE', 'L', 'KLS-XIIPA'],
    ['MRD-XIIPA-16', 'YOSEFIN WONMALY', 'P', 'KLS-XIIPA'],

    // KELAS XI-IPS (16 murid)
    ['MRD-XIIPS-01', 'ALMENDO INGRATUBUN', 'L', 'KLS-XIIPS'],
    ['MRD-XIIPS-02', 'ANTANASIUS ELLY SANAKY', 'L', 'KLS-XIIPS'],
    ['MRD-XIIPS-03', 'CHELSEA PATTYPELOHY', 'P', 'KLS-XIIPS'],
    ['MRD-XIIPS-04', 'FILIA HAKAPAA', 'P', 'KLS-XIIPS'],
    ['MRD-XIIPS-05', 'FRINALDO SAHULAU', 'L', 'KLS-XIIPS'],
    ['MRD-XIIPS-06', 'GABRIELA MARAHINA', 'P', 'KLS-XIIPS'],
    ['MRD-XIIPS-07', 'GIOVANY LEUNUFNA', 'L', 'KLS-XIIPS'],
    ['MRD-XIIPS-08', 'GLORY SILAYA', 'P', 'KLS-XIIPS'],
    ['MRD-XIIPS-09', 'GUSTY LOUPATTY', 'P', 'KLS-XIIPS'],
    ['MRD-XIIPS-10', 'IRVIN TITASAM', 'L', 'KLS-XIIPS'],
    ['MRD-XIIPS-11', 'IVON SOUMOKIL', 'P', 'KLS-XIIPS'],
    ['MRD-XIIPS-12', 'JENNY KOLOHUWEY', 'P', 'KLS-XIIPS'],
    ['MRD-XIIPS-13', 'JOEL MADA', 'L', 'KLS-XIIPS'],
    ['MRD-XIIPS-14', 'MARVEL APITULA', 'L', 'KLS-XIIPS'],
    ['MRD-XIIPS-15', 'MORES ILERY', 'L', 'KLS-XIIPS'],
    ['MRD-XIIPS-16', 'YULIANA WATHURU', 'P', 'KLS-XIIPS'],

    // KELAS XII-IPA (6 murid)
    ['MRD-XIIIPA-01', 'ALVIEDA S. D. HUKOM', 'L', 'KLS-XIII-IPA'],
    ['MRD-XIIIPA-02', 'ANELITA JALMAF', 'P', 'KLS-XIII-IPA'],
    ['MRD-XIIIPA-03', 'ANGEL SIAHAYA', 'P', 'KLS-XIII-IPA'],
    ['MRD-XIIIPA-04', 'DORKAS MALOKY', 'P', 'KLS-XIII-IPA'],
    ['MRD-XIIIPA-05', 'JHON M. ELAKE', 'L', 'KLS-XIII-IPA'],
    ['MRD-XIIIPA-06', 'OKTAVIA DAMA', 'P', 'KLS-XIII-IPA'],

    // KELAS XII-IPS (19 murid)
    ['MRD-XIIIPS-01', 'ARIEL WONKUHY', 'L', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-02', 'CHRISTIAN SIRAH', 'L', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-03', 'CORNELES HOROHURA', 'L', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-04', 'Dovandri Sopalatu', 'L', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-05', 'FISTY RUTUMALESSY', 'P', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-06', 'GLEN J. HOROKUBUN', 'L', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-07', 'HELENA WAELARUNO', 'P', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-08', 'JEKRIS SILFATA', 'L', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-09', 'JUAN KOHUNUSSA', 'L', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-10', 'KELVIN KOHUNUSSA', 'L', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-11', 'MARSYA YAMLEAAN', 'P', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-12', 'MELANI LAWETODA', 'P', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-13', 'PASCA DE FRETES', 'L', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-14', 'PATRICIO KAPITAN', 'L', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-15', 'PETRA TOISUTA', 'L', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-16', 'RANI RATUEMBUN', 'P', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-17', 'REVAN MAATOKE', 'L', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-18', 'RIVALDI SIAHAYA', 'L', 'KLS-XIII-IPS'],
    ['MRD-XIIIPS-19', 'SAUHAU MARAYATE', 'L', 'KLS-XIII-IPS'],
  ];

  const checkById = db.prepare(`SELECT 1 FROM students WHERE id = ?`);
  const checkByNameClass = db.prepare(
    `SELECT 1 FROM students WHERE LOWER(full_name) = LOWER(?) AND class_id = ?`
  );
  const insertStudent = db.prepare(
    `INSERT INTO students (id, nis, nisn, full_name, gender, class_id, is_active)
     VALUES (?, '', '', ?, ?, ?, 1)`
  );

  const tx = db.transaction(() => {
    for (const [id, fullName, gender, classId] of officialStudents) {
      if (checkById.get(id) || checkByNameClass.get(fullName, classId)) continue;
      insertStudent.run(id, fullName, gender, classId);
    }
  });

  tx();
}

function seedInitialSchedulesIfEmpty(db: Database.Database) {
  const countRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM class_schedules`)
    .get() as { cnt: number };
  if (countRow.cnt > 0) return;

  const settings = db
    .prepare(`SELECT active_academic_year_id, active_semester_id FROM school_settings LIMIT 1`)
    .get() as { active_academic_year_id: string; active_semester_id: string } | undefined;
  if (!settings) return;

  const assignments = db
    .prepare(
      `SELECT ta.class_id, ta.subject_id, ta.teacher_id, c.name AS class_name
       FROM teaching_assignments ta
       JOIN classes c ON c.id = ta.class_id
       WHERE ta.academic_year_id = ?
       ORDER BY c.id ASC, ta.subject_id ASC`
    )
    .all(settings.active_academic_year_id) as Array<{
    class_id: string;
    subject_id: string;
    teacher_id: string;
    class_name: string;
  }>;

  if (assignments.length === 0) return;

  // Standard 2-JP lesson blocks (Senin-Sabtu) so teachers & classes never overlap
  const blockTimes: Array<[number, string, string]> = [
    [1, '07:30', '09:00'],
    [2, '09:00', '10:30'],
    [3, '10:50', '12:20'],
    [4, '12:40', '14:10'],
  ];

  const usedClassSlot = new Set<string>();
  const usedTeacherSlot = new Set<string>();
  const insertStmt = db.prepare(
    `INSERT INTO class_schedules (
      id, academic_year_id, semester_id, day_of_week, period_number,
      start_time, end_time, class_id, subject_id, teacher_id, room, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')`
  );

  const tx = db.transaction(() => {
    let idx = 1;
    // Spread across Senin (1) .. Sabtu (6) cleanly without class or teacher collisions
    for (const a of assignments) {
      let placed = false;
      for (let day = 1; day <= 6 && !placed; day++) {
        const maxBlock = day === 6 ? 2 : 4;
        for (let b = 0; b < maxBlock && !placed; b++) {
          const [periodNum, startTime, endTime] = blockTimes[b];
          const classKey = `${day}-${periodNum}-${a.class_id}`;
          const teacherKey = `${day}-${periodNum}-${a.teacher_id}`;
          if (!usedClassSlot.has(classKey) && !usedTeacherSlot.has(teacherKey)) {
            usedClassSlot.add(classKey);
            usedTeacherSlot.add(teacherKey);
            insertStmt.run(
              `JDW-${String(idx++).padStart(3, '0')}`,
              settings.active_academic_year_id,
              settings.active_semester_id,
              day,
              periodNum,
              startTime,
              endTime,
              a.class_id,
              a.subject_id,
              a.teacher_id,
              `Ruang ${a.class_name}`
            );
            placed = true;
          }
        }
      }
    }
  });

  tx();
}
