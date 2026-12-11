export type UserRole = 'admin' | 'kepala_sekolah' | 'guru' | 'wali_kelas';

export type GradeStatus =
  | 'BELUM DIINPUT'
  | 'PROSES PENILAIAN'
  | 'BELUM LENGKAP'
  | 'LENGKAP'
  | 'TUNTAS'
  | 'BELUM TUNTAS';

export interface SchoolSettings {
  id: string;
  schoolName: string;
  appName: string;
  address: string;
  location: string;
  principalName: string;
  principalNip: string;
  npsn: string;
  documentCode: string;
  documentCity: string;
  reportDate: string;
  logoUrl: string;
  activeAcademicYearId: string;
  activeSemesterId: string;
  googleSheetId: string;
  googleSheetUrl: string;
  lastSyncedAt: string | null;
}

export interface AcademicYear {
  id: string;
  name: string;
  isActive: boolean;
  startDate: string;
  endDate: string;
}

export interface Semester {
  id: string;
  academicYearId: string;
  name: 'Ganjil' | 'Genap';
  isActive: boolean;
  gradingStartDate: string;
  gradingDeadline: string;
  isGradingOpen: boolean;
}

export interface ClassRoom {
  id: string;
  name: string;
  gradeLevel: 'X' | 'XI' | 'XII';
  track: string;
  studentCount?: number;
  homeroomTeacherId?: string | null;
  homeroomTeacherName?: string | null;
}

export interface Teacher {
  id: string;
  fullName: string;
  nip: string;
  position: string;
  notes: string;
  isActive: boolean;
  userId?: string | null;
  username?: string | null;
}

export interface Student {
  id: string;
  nis: string;
  nisn: string;
  fullName: string;
  gender: 'L' | 'P';
  classId: string;
  className?: string;
  isActive: boolean;
}

export interface Subject {
  id: string;
  code: string;
  name: string;
  category: string;
  isMandatory: boolean;
  classIds: string[];
  isConfigured: boolean;
}

export interface TeachingAssignment {
  id: string;
  teacherId: string;
  teacherName?: string;
  subjectId: string;
  subjectName?: string;
  classId: string;
  className?: string;
  academicYearId: string;
}

export interface HomeroomAssignment {
  id: string;
  teacherId: string;
  teacherName?: string;
  classId: string;
  className?: string;
  academicYearId: string;
}

export interface UserAccount {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  teacherId: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  position?: string;
  subjects?: string[];
  classes?: string[];
  homeroomClassId?: string | null;
  homeroomClassName?: string | null;
}

export interface AuthUser {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  teacherId: string | null;
  mustChangePassword: boolean;
  homeroomClassId: string | null;
  homeroomClassName: string | null;
  assignments: TeachingAssignment[];
}

export type ComponentCode =
  | 'F1' | 'F2' | 'F3' | 'F4' | 'F5' | 'F6' | 'F7' | 'F8'
  | 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6'
  | 'SAS';

export interface ComponentRule {
  code: ComponentCode;
  group: 'FORMATIF' | 'SUMATIF' | 'SAS';
  enabled: boolean;
  required: boolean;
  label: string;
}

export interface AssessmentConfig {
  id: string;
  subjectId: string;
  classId: string;
  semesterId: string;
  academicYearId: string;
  weightFormatif: number;
  weightSumatif: number;
  weightSas: number;
  components: ComponentRule[];
}

export interface PredicateRule {
  id: string;
  label: string;
  minScore: number;
  maxScore: number;
  sortOrder: number;
}

export interface KktpSetting {
  id: string;
  subjectId: string;
  subjectName?: string;
  classId: string;
  className?: string;
  semesterId: string;
  academicYearId: string;
  kktpValue: number;
}

export interface StudentScoreRow {
  studentId: string;
  nis: string;
  nisn: string;
  studentName: string;
  gender: 'L' | 'P';
  scores: Record<ComponentCode, number | null>;
  avgFormatif: number | null;
  avgSumatif: number | null;
  sasScore: number | null;
  finalScore: number | null;
  predicate: string;
  status: GradeStatus;
  missingRequired: ComponentCode[];
  updatedAt: string | null;
}

export interface CapaianPembelajaran {
  id: string;
  code: string;
  element: string;
  competency: string;
  description: string;
  indicator: string;
  subjectId: string;
  classId: string;
  semesterId: string;
  academicYearId: string;
  mappedComponents: ComponentCode[];
}

export interface StudentCpAchievement {
  cpId: string;
  cpCode: string;
  competency: string;
  description: string;
  mappedComponents: ComponentCode[];
  filledComponents: ComponentCode[];
  averageScore: number | null;
  achieved: boolean | null;
}

export interface ReportDescriptionRecord {
  id?: string;
  studentId: string;
  subjectId: string;
  classId: string;
  semesterId: string;
  academicYearId: string;
  generatedText: string;
  finalText: string;
  status: 'DATA CAPAIAN BELUM LENGKAP' | 'DRAFT' | 'DIEDIT' | 'DISETUJUI';
  isEdited: boolean;
  needsUpdate: boolean;
  sourceSignature: string;
  approvedAt: string | null;
  updatedAt: string | null;
}

export interface GradeHistoryItem {
  id: string;
  studentId: string;
  studentName: string;
  componentCode: string;
  oldValue: number | null;
  newValue: number | null;
  changedByName: string;
  changedAt: string;
}

export interface HomeroomNote {
  studentId: string;
  classId: string;
  semesterId: string;
  academicYearId: string;
  note: string;
  attendanceSick: number;
  attendancePermit: number;
  attendanceAbsent: number;
}

export interface LegerStudentRow {
  studentId: string;
  nis: string;
  nisn: string;
  studentName: string;
  classId: string;
  className: string;
  subjectScores: Record<string, {
    finalScore: number | null;
    status: GradeStatus;
    predicate: string;
    kktp: number;
  }>;
  completedMandatoryCount: number;
  totalMandatoryCount: number;
  averageScore: number | null;
  allMandatoryComplete: boolean;
  rank: number | null;
  rankingStatus: 'FINAL' | 'BELUM DAPAT DIPERINGKATKAN';
  passingCount: number;
  notPassingCount: number;
  notes: string;
}

export interface LegerResponse {
  classRoom: ClassRoom;
  semester: Semester;
  academicYear: AcademicYear;
  subjects: Subject[];
  rows: LegerStudentRow[];
  isRankingFinal: boolean;
  incompleteStudentCount: number;
}

export interface ActivityLog {
  id: string;
  userId: string | null;
  username: string;
  userFullName: string;
  role: string;
  action: string;
  entityType: string;
  entityId: string;
  detail: string;
  oldValue: string | null;
  newValue: string | null;
  createdAt: string;
}

export interface ClassSchedule {
  id: string;
  academicYearId: string;
  semesterId: string;
  dayOfWeek: number; // 1 = Senin .. 6 = Sabtu
  dayName: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  classId: string;
  className: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  teacherId: string;
  teacherName: string;
  room: string;
  notes: string;
}

export type AttendanceStatus = 'H' | 'S' | 'I' | 'A';

export interface JournalStudentAttendance {
  studentId: string;
  studentName: string;
  gender: 'L' | 'P';
  status: AttendanceStatus;
}

export interface TeachingJournal {
  id: string;
  academicYearId: string;
  semesterId: string;
  journalDate: string;
  dayOfWeek: number;
  dayName: string;
  periodLabel: string;
  classId: string;
  className: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  teacherId: string;
  teacherName: string;
  scheduleId: string | null;
  topic: string;
  activities: string;
  presentCount: number;
  sickCount: number;
  permitCount: number;
  absentCount: number;
  notes: string;
  createdByUserId: string | null;
  createdAt: string;
  studentAttendances?: JournalStudentAttendance[];
}

export interface StudentAttendanceAbsenceDetail {
  journalId: string;
  journalDate: string;
  dayName: string;
  periodLabel: string;
  status: Exclude<AttendanceStatus, 'H'>;
  subjectName: string;
  teacherName: string;
}

export interface StudentAttendanceReportRow {
  studentId: string;
  studentName: string;
  gender: 'L' | 'P';
  classId: string;
  className: string;
  totalSessions: number;
  presentCount: number;
  sickCount: number;
  permitCount: number;
  absentCount: number;
  attendanceRate: number | null;
  absenceDetails: StudentAttendanceAbsenceDetail[];
}

export interface StudentAttendanceReportResponse {
  activeYear: { id: string; name: string } | null;
  activeSemester: { id: string; name: string } | null;
  filters: {
    classId: string;
    teacherId: string;
    dateFrom: string;
    dateTo: string;
  };
  summary: {
    totalStudents: number;
    studentsWithRecords: number;
    totalRecords: number;
    present: number;
    sick: number;
    permit: number;
    absent: number;
    attendanceRate: number | null;
  };
  rows: StudentAttendanceReportRow[];
}

export interface JournalMonitoringTeacherRow {
  teacherId: string;
  teacherName: string;
  position: string;
  assignedSubjects: string[];
  assignedClasses: string[];
  weeklyScheduleCount: number;
  journalCount: number;
  todayScheduled: number;
  todaySubmitted: number;
  lastSubmittedDate: string | null;
  lastSubmittedAt: string | null;
  totalPresent: number;
  totalSick: number;
  totalPermit: number;
  totalAbsent: number;
  attendanceRate: number | null;
  status: 'SUDAH_INPUT' | 'BELUM_INPUT';
}

export interface DailyScheduleComplianceItem {
  scheduleId: string;
  dayOfWeek: number;
  dayName: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  teacherId: string;
  teacherName: string;
  room: string;
  isFilled: boolean;
  journal: {
    id: string;
    topic: string;
    activities: string;
    presentCount: number;
    sickCount: number;
    permitCount: number;
    absentCount: number;
    createdAt: string;
  } | null;
}

export interface JournalMonitoringResponse {
  academicYearId: string;
  semesterId: string;
  monitorDate: string;
  monitorDayName: string;
  filters: {
    classId: string;
    teacherId: string;
    dateFrom: string;
    dateTo: string;
  };
  summary: {
    totalTeachersAssigned: number;
    teachersSubmittedCount: number;
    teachersNotSubmittedCount: number;
    totalJournals: number;
    todayScheduledSlots: number;
    todayFilledSlots: number;
    todayCompliancePct: number | null;
    avgAttendanceRate: number | null;
  };
  teacherRecap: JournalMonitoringTeacherRow[];
  dailyScheduleCheck: DailyScheduleComplianceItem[];
  journals: TeachingJournal[];
}

export interface HomeroomSubjectAverage {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  teacherName: string;
  kktp: number;
  averageScore: number | null;
  highestScore: number | null;
  lowestScore: number | null;
  gradedCount: number;
  studentCount: number;
  passingCount: number;
  passingPct: number;
}

export const FORMATIF_CODES: ComponentCode[] = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8'];
export const SUMATIF_CODES: ComponentCode[] = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
export const ALL_COMPONENT_CODES: ComponentCode[] = [...FORMATIF_CODES, ...SUMATIF_CODES, 'SAS'];
