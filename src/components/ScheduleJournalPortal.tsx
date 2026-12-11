import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  BookOpenCheck,
  Clock,
  LogIn,
  Plus,
  Trash2,
  CheckCircle2,
  Printer,
  Filter,
  ClipboardEdit,
  Search,
  ArrowRight,
  Users,
  GraduationCap,
  MapPin,
  X,
  BarChart3,
  UserCheck,
  FileSpreadsheet,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import {
  AttendanceStatus,
  AuthUser,
  ClassSchedule,
  SchoolSettings,
  StudentAttendanceReportResponse,
  TeachingJournal,
} from '../types/academic';
import { apiFetch } from '../lib/api';
import { subscribeRealtime } from '../lib/realtime';
import {
  downloadJournalsPdf,
  downloadStudentAttendancePdf,
  exportStudentAttendanceXlsx,
} from '../lib/exporters';
import { useToast } from './ToastContext';
import { SchoolLogo } from './SchoolLogo';
import campusHeroImg from '../assets/images/school_campus_hero_1796972274408.jpg';
import classroomImg from '../assets/images/classroom_learning_amahai_1796975471650.jpg';

interface AttendanceBucket {
  journals: number;
  present: number;
  sick: number;
  permit: number;
  absent: number;
  attendanceRate: number | null;
}

interface PortalClass {
  id: string;
  name: string;
  gradeLevel: string;
  track: string;
  studentCount: number;
  maleCount: number;
  femaleCount: number;
  subjectCount: number;
  homeroomTeacherName: string | null;
  attendanceToday: AttendanceBucket;
  attendanceSemester: AttendanceBucket;
  gradedCount: number;
  avgFinalScore: number | null;
}

interface PortalTeacher {
  id: string;
  fullName: string;
  position: string;
}

interface PortalSubject {
  id: string;
  code: string;
  name: string;
  category: string;
}

interface PortalAssignment {
  teacherId: string;
  subjectId: string;
  classId: string;
}

interface PortalStudent {
  id: string;
  fullName: string;
  gender: 'L' | 'P';
  classId: string;
}

interface PortalPayload {
  settings: Partial<SchoolSettings>;
  activeYear: { id: string; name: string } | null;
  activeSemester: { id: string; name: string; isGradingOpen: boolean } | null;
  classes: PortalClass[];
  attendanceSummary?: {
    today: AttendanceBucket;
    semester: AttendanceBucket;
  };
  teachers: PortalTeacher[];
  subjects: PortalSubject[];
  assignments: PortalAssignment[];
  students: PortalStudent[];
  schedules: ClassSchedule[];
  journals: TeachingJournal[];
}

const DAYS: Array<{ id: number; label: string }> = [
  { id: 1, label: 'Senin' },
  { id: 2, label: 'Selasa' },
  { id: 3, label: 'Rabu' },
  { id: 4, label: 'Kamis' },
  { id: 5, label: 'Jumat' },
  { id: 6, label: 'Sabtu' },
];

const SIAKAD_CAPABILITIES = [
  {
    num: '01',
    title: 'Penilaian Terpadu Satu Halaman',
    description:
      'Guru menginput nilai Formatif, Sumatif, dan SAS pada satu tampilan tanpa berpindah menu, lengkap dengan kalkulasi nilai akhir otomatis dan pemetaan Capaian Pembelajaran (CP).',
  },
  {
    num: '02',
    title: 'Leger Resmi, Grafik & Rapor PDF Gabungan',
    description:
      'Wali kelas memantau perbandingan rata-rata antar mata pelajaran secara interaktif, mencetak leger resmi PDF dan Excel, serta mengunduh seluruh rapor kelas dalam satu dokumen PDF.',
  },
  {
    num: '03',
    title: 'Sinkronisasi Google Sheets Sekolah',
    description:
      'Data master guru, murid, penilaian, leger, dan deskripsi rapor terhubung langsung dengan 22 lembar kerja spreadsheet sekolah untuk pelaporan dan pengarsipan digital.',
  },
  {
    num: '04',
    title: 'Pembaruan Langsung Lintas Akun',
    description:
      'Perubahan jadwal pelajaran, jurnal mengajar harian, maupun nilai mata pelajaran langsung tersinkronisasi ke akun Administrator, Kepala Sekolah, Wali Kelas, dan Guru.',
  },
];

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getTodaySchoolDay(): number {
  const jsDay = new Date().getDay(); // 0=Sun..6=Sat
  return jsDay >= 1 && jsDay <= 6 ? jsDay : 1;
}

function formatDateId(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return dt.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function formatTrackLabel(track: string, gradeLevel: string): string {
  const upper = (track || '').toUpperCase();
  if (upper === 'IPA') return `Tingkat ${gradeLevel} · Peminatan IPA`;
  if (upper === 'IPS') return `Tingkat ${gradeLevel} · Peminatan IPS`;
  return `Tingkat ${gradeLevel} · Fase E Umum`;
}

interface ScheduleJournalPortalProps {
  mode: 'public' | 'workspace';
  user?: AuthUser | null;
  schoolOverride?: SchoolSettings | null;
  onOpenLogin?: () => void;
}

export function ScheduleJournalPortal({
  mode,
  user,
  schoolOverride,
  onOpenLogin,
}: ScheduleJournalPortalProps) {
  const { notify } = useToast();
  const topicInputRef = useRef<HTMLInputElement | null>(null);

  const [portal, setPortal] = useState<PortalPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [classroomImgFailed, setClassroomImgFailed] = useState(false);

  // Schedule filters
  const [selectedDay, setSelectedDay] = useState<number>(getTodaySchoolDay()); // 0 = Semua Hari
  const [scheduleClassFilter, setScheduleClassFilter] = useState<string>('');
  const [scheduleSearch, setScheduleSearch] = useState<string>('');

  // Teacher directory filter (public homepage)
  const [teacherSearch, setTeacherSearch] = useState<string>('');

  // Public homepage statistics toggles
  const [attendanceScope, setAttendanceScope] = useState<'today' | 'semester'>('semester');
  const [statsChartMode, setStatsChartMode] = useState<'students' | 'attendance'>('students');

  // Journal form state
  const [journalDate, setJournalDate] = useState<string>(getTodayIso());
  const [classId, setClassId] = useState<string>('');
  const [subjectId, setSubjectId] = useState<string>('');
  const [teacherId, setTeacherId] = useState<string>(user?.teacherId || '');
  const [periodLabel, setPeriodLabel] = useState<string>('Jam 1 (07:30–09:00)');
  const [scheduleId, setScheduleId] = useState<string | null>(null);
  const [topic, setTopic] = useState<string>('');
  const [activities, setActivities] = useState<string>('');
  const [studentAttendanceMap, setStudentAttendanceMap] = useState<
    Record<string, AttendanceStatus>
  >({});
  const [notes, setNotes] = useState<string>('');
  const [savingJournal, setSavingJournal] = useState(false);

  // Journal log filters
  const [logDateFilter, setLogDateFilter] = useState<string>('');
  const [logClassFilter, setLogClassFilter] = useState<string>('');
  const [logTeacherFilter, setLogTeacherFilter] = useState<string>('');

  // Per-student complete attendance report state
  const [attReport, setAttReport] = useState<StudentAttendanceReportResponse | null>(null);
  const [attReportLoading, setAttReportLoading] = useState<boolean>(true);
  const [attClassFilter, setAttClassFilter] = useState<string>('');
  const [attTeacherFilter, setAttTeacherFilter] = useState<string>('');
  const [attDateFrom, setAttDateFrom] = useState<string>('');
  const [attDateTo, setAttDateTo] = useState<string>('');
  const [attStudentSearch, setAttStudentSearch] = useState<string>('');
  const [attOnlyAbsent, setAttOnlyAbsent] = useState<boolean>(false);

  // Admin add-schedule form state
  const [showAddSchedule, setShowAddSchedule] = useState(false);
  const [newSchDay, setNewSchDay] = useState<number>(1);
  const [newSchPeriod, setNewSchPeriod] = useState<number>(1);
  const [newSchStart, setNewSchStart] = useState<string>('07:30');
  const [newSchEnd, setNewSchEnd] = useState<string>('09:00');
  const [newSchClass, setNewSchClass] = useState<string>('');
  const [newSchSubject, setNewSchSubject] = useState<string>('');
  const [newSchTeacher, setNewSchTeacher] = useState<string>('');
  const [newSchRoom, setNewSchRoom] = useState<string>('');
  const [savingSchedule, setSavingSchedule] = useState(false);

  const canManageSchedules = mode === 'workspace' && user?.role === 'admin';

  const loadPortal = useCallback(async () => {
    try {
      const data = await apiFetch<PortalPayload>('/api/public/portal');
      setPortal(data);
      setClassId((prev) => prev || data.classes[0]?.id || '');
      setNewSchClass((prev) => prev || data.classes[0]?.id || '');
      setNewSchSubject((prev) => prev || data.subjects[0]?.id || '');
      setNewSchTeacher((prev) => prev || data.teachers[0]?.id || '');
    } catch (err: any) {
      notify('error', 'Gagal memuat jadwal & jurnal', err.message);
    } finally {
      setLoading(false);
    }
  }, [notify]);

  const loadAttendanceReport = useCallback(async () => {
    setAttReportLoading(true);
    try {
      const qs = new URLSearchParams();
      if (attClassFilter) qs.set('classId', attClassFilter);
      if (attTeacherFilter) qs.set('teacherId', attTeacherFilter);
      if (attDateFrom) qs.set('dateFrom', attDateFrom);
      if (attDateTo) qs.set('dateTo', attDateTo);
      const queryStr = qs.toString();
      const data = await apiFetch<StudentAttendanceReportResponse>(
        `/api/public/attendance-report${queryStr ? `?${queryStr}` : ''}`
      );
      setAttReport(data);
    } catch (err: any) {
      notify('error', 'Gagal memuat laporan kehadiran murid', err.message);
    } finally {
      setAttReportLoading(false);
    }
  }, [attClassFilter, attTeacherFilter, attDateFrom, attDateTo, notify]);

  useEffect(() => {
    loadPortal();
  }, [loadPortal]);

  useEffect(() => {
    loadAttendanceReport();
  }, [loadAttendanceReport]);

  // Listen to WebSocket updates when logged in
  useEffect(() => {
    if (mode !== 'workspace') return;
    return subscribeRealtime((msg) => {
      if (msg.type === 'schedules:updated' || msg.type === 'journals:updated') {
        loadPortal();
        if (msg.type === 'journals:updated') {
          loadAttendanceReport();
        }
      }
    });
  }, [mode, loadPortal, loadAttendanceReport]);

  const scrollToSection = useCallback((sectionId: string, focusTopic = false) => {
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (focusTopic) {
      setTimeout(() => topicInputRef.current?.focus(), 300);
    }
  }, []);

  const selectedClassObj = useMemo(
    () => portal?.classes.find((c) => c.id === classId) || null,
    [portal, classId]
  );

  // Active students belonging to the currently selected class (sorted A-Z)
  const studentsInSelectedClass = useMemo(() => {
    if (!portal || !classId) return [];
    return (portal.students || []).filter((st) => st.classId === classId);
  }, [portal, classId]);

  // Reset per-student attendance map to all Hadir ('H') whenever the selected class changes
  useEffect(() => {
    if (!classId || studentsInSelectedClass.length === 0) {
      setStudentAttendanceMap({});
      return;
    }
    const next: Record<string, AttendanceStatus> = {};
    for (const st of studentsInSelectedClass) {
      next[st.id] = 'H';
    }
    setStudentAttendanceMap(next);
  }, [classId, studentsInSelectedClass]);

  const setStudentStatus = (studentId: string, status: AttendanceStatus) => {
    setStudentAttendanceMap((prev) => ({ ...prev, [studentId]: status }));
  };

  const resetAllStudentsPresent = () => {
    const next: Record<string, AttendanceStatus> = {};
    for (const st of studentsInSelectedClass) {
      next[st.id] = 'H';
    }
    setStudentAttendanceMap(next);
  };

  // Auto-calculated H/S/I/A totals from the per-student attendance checklist
  const attendanceTotals = useMemo(() => {
    let present = 0;
    let sick = 0;
    let permit = 0;
    let absent = 0;
    const nonPresentNames: Array<{ name: string; status: AttendanceStatus }> = [];
    for (const st of studentsInSelectedClass) {
      const status = studentAttendanceMap[st.id] || 'H';
      if (status === 'H') present++;
      else if (status === 'S') {
        sick++;
        nonPresentNames.push({ name: st.fullName, status });
      } else if (status === 'I') {
        permit++;
        nonPresentNames.push({ name: st.fullName, status });
      } else if (status === 'A') {
        absent++;
        nonPresentNames.push({ name: st.fullName, status });
      }
    }
    return { present, sick, permit, absent, nonPresentNames };
  }, [studentsInSelectedClass, studentAttendanceMap]);

  // Auto-select official assigned teacher when class & subject change
  const handleClassSubjectChange = (nextClassId: string, nextSubjectId: string) => {
    setClassId(nextClassId);
    setSubjectId(nextSubjectId);
    setScheduleId(null);
    if (!portal || !nextClassId || !nextSubjectId) return;
    const match = portal.assignments.find(
      (a) => a.classId === nextClassId && a.subjectId === nextSubjectId
    );
    if (match) {
      setTeacherId(match.teacherId);
    }
  };

  // Click "Isi Jurnal" from a schedule row or hero preview
  const handlePickSchedule = (sch: ClassSchedule) => {
    setClassId(sch.classId);
    setSubjectId(sch.subjectId);
    setTeacherId(sch.teacherId);
    setScheduleId(sch.id);
    setPeriodLabel(`Jam ${sch.periodNumber} (${sch.startTime}–${sch.endTime})`);
    scrollToSection('input-jurnal', true);
  };

  // Jump from a class profile card directly into that class's full schedule
  const handleViewClassSchedule = (targetClassId: string) => {
    setScheduleClassFilter(targetClassId);
    setSelectedDay(0);
    setScheduleSearch('');
    scrollToSection('jadwal-pelajaran');
  };

  // Prefill Input Jurnal form for a specific class from the class statistics table
  const handleQuickJournalForClass = (targetClassId: string) => {
    setClassId(targetClassId);
    setScheduleId(null);
    scrollToSection('input-jurnal', true);
  };

  // Jump from a teacher directory entry directly into that teacher's schedule
  const handleViewTeacherSchedule = (teacherFullName: string) => {
    setScheduleClassFilter('');
    setSelectedDay(0);
    setScheduleSearch(teacherFullName);
    scrollToSection('jadwal-pelajaran');
  };

  const handleSubmitJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!classId || !subjectId || !teacherId) {
      notify(
        'warning',
        'Data belum lengkap',
        'Pilih kelas, mata pelajaran, dan guru pengampu terlebih dahulu.'
      );
      return;
    }
    if (topic.trim().length < 3) {
      notify(
        'warning',
        'Materi belum diisi',
        'Tuliskan materi atau pokok bahasan pembelajaran minimal 3 karakter.'
      );
      return;
    }
    setSavingJournal(true);
    try {
      const endpoint = mode === 'workspace' && user ? '/api/journals' : '/api/public/journals';
      const studentAttendances = studentsInSelectedClass.map((st) => ({
        studentId: st.id,
        status: studentAttendanceMap[st.id] || 'H',
      }));
      await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          journalDate,
          classId,
          subjectId,
          teacherId,
          periodLabel,
          scheduleId,
          topic: topic.trim(),
          activities: activities.trim(),
          presentCount: attendanceTotals.present,
          sickCount: attendanceTotals.sick,
          permitCount: attendanceTotals.permit,
          absentCount: attendanceTotals.absent,
          studentAttendances,
          notes: notes.trim(),
        }),
      });
      notify('success', 'Jurnal mengajar & absensi murid berhasil disimpan');
      setTopic('');
      setActivities('');
      setNotes('');
      setScheduleId(null);
      resetAllStudentsPresent();
      await Promise.all([loadPortal(), loadAttendanceReport()]);
    } catch (err: any) {
      notify('error', 'Gagal menyimpan jurnal', err.message);
    } finally {
      setSavingJournal(false);
    }
  };

  const handleDeleteJournal = async (id: string) => {
    try {
      await apiFetch(`/api/journals/${encodeURIComponent(id)}`, { method: 'DELETE' });
      notify('success', 'Jurnal mengajar dihapus');
      await Promise.all([loadPortal(), loadAttendanceReport()]);
    } catch (err: any) {
      notify('error', 'Gagal menghapus jurnal', err.message);
    }
  };

  const handleAddSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSchedule(true);
    try {
      await apiFetch('/api/schedules', {
        method: 'POST',
        body: JSON.stringify({
          dayOfWeek: newSchDay,
          periodNumber: newSchPeriod,
          startTime: newSchStart,
          endTime: newSchEnd,
          classId: newSchClass,
          subjectId: newSchSubject,
          teacherId: newSchTeacher,
          room:
            newSchRoom ||
            `Ruang ${portal?.classes.find((c) => c.id === newSchClass)?.name || ''}`,
        }),
      });
      notify('success', 'Jadwal pelajaran berhasil ditambahkan');
      setShowAddSchedule(false);
      await loadPortal();
    } catch (err: any) {
      notify('error', 'Gagal menambah jadwal', err.message);
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleDeleteSchedule = async (id: string) => {
    try {
      await apiFetch(`/api/schedules/${encodeURIComponent(id)}`, { method: 'DELETE' });
      notify('success', 'Entri jadwal dihapus');
      await loadPortal();
    } catch (err: any) {
      notify('error', 'Gagal menghapus jadwal', err.message);
    }
  };

  const filteredSchedules = useMemo(() => {
    if (!portal) return [];
    const q = scheduleSearch.trim().toLowerCase();
    return portal.schedules.filter((s) => {
      if (selectedDay > 0 && s.dayOfWeek !== selectedDay) return false;
      if (scheduleClassFilter && s.classId !== scheduleClassFilter) return false;
      if (q) {
        const hay = `${s.teacherName} ${s.subjectName} ${s.subjectCode} ${s.className} ${s.room || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [portal, selectedDay, scheduleClassFilter, scheduleSearch]);

  const filteredJournals = useMemo(() => {
    if (!portal) return [];
    return portal.journals.filter((j) => {
      if (logDateFilter && j.journalDate !== logDateFilter) return false;
      if (logClassFilter && j.classId !== logClassFilter) return false;
      if (logTeacherFilter && j.teacherId !== logTeacherFilter) return false;
      return true;
    });
  }, [portal, logDateFilter, logClassFilter, logTeacherFilter]);

  const filteredAttendanceRows = useMemo(() => {
    if (!attReport) return [];
    const q = attStudentSearch.trim().toLowerCase();
    return attReport.rows.filter((r) => {
      if (attOnlyAbsent && r.sickCount + r.permitCount + r.absentCount === 0) return false;
      if (q) {
        const hay = `${r.studentName} ${r.className}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [attReport, attStudentSearch, attOnlyAbsent]);

  const displayedAttSummary = useMemo(() => {
    let totalSessions = 0;
    let present = 0;
    let sick = 0;
    let permit = 0;
    let absent = 0;
    for (const r of filteredAttendanceRows) {
      totalSessions += r.totalSessions;
      present += r.presentCount;
      sick += r.sickCount;
      permit += r.permitCount;
      absent += r.absentCount;
    }
    return {
      students: filteredAttendanceRows.length,
      totalSessions,
      present,
      sick,
      permit,
      absent,
      rate: totalSessions > 0 ? Math.round((present / totalSessions) * 1000) / 10 : null,
    };
  }, [filteredAttendanceRows]);

  const filteredTeachers = useMemo(() => {
    if (!portal) return [];
    const q = teacherSearch.trim().toLowerCase();
    if (!q) return portal.teachers;
    return portal.teachers.filter(
      (t) =>
        t.fullName.toLowerCase().includes(q) || (t.position || '').toLowerCase().includes(q)
    );
  }, [portal, teacherSearch]);

  const todayIso = getTodayIso();
  const todayDayNum = getTodaySchoolDay();
  const todayDayLabel = DAYS.find((d) => d.id === todayDayNum)?.label || 'Senin';

  const todaySchedules = useMemo(
    () => (portal ? portal.schedules.filter((s) => s.dayOfWeek === todayDayNum) : []),
    [portal, todayDayNum]
  );

  const todayScheduleCount = todaySchedules.length;

  const todayJournalCount = useMemo(
    () => (portal ? portal.journals.filter((j) => j.journalDate === todayIso).length : 0),
    [portal, todayIso]
  );

  const totalStudents = useMemo(
    () => (portal ? portal.classes.reduce((sum, c) => sum + (c.studentCount || 0), 0) : 0),
    [portal]
  );

  const totalMale = useMemo(
    () => (portal ? portal.classes.reduce((sum, c) => sum + (c.maleCount || 0), 0) : 0),
    [portal]
  );

  const totalFemale = useMemo(
    () => (portal ? portal.classes.reduce((sum, c) => sum + (c.femaleCount || 0), 0) : 0),
    [portal]
  );

  const activeAttendanceSummary = useMemo<AttendanceBucket>(() => {
    const empty: AttendanceBucket = {
      journals: 0,
      present: 0,
      sick: 0,
      permit: 0,
      absent: 0,
      attendanceRate: null,
    };
    if (!portal?.attendanceSummary) return empty;
    return attendanceScope === 'today'
      ? portal.attendanceSummary.today
      : portal.attendanceSummary.semester;
  }, [portal, attendanceScope]);

  const classStatsChartData = useMemo(() => {
    if (!portal) return [];
    return portal.classes.map((c) => {
      const att = attendanceScope === 'today' ? c.attendanceToday : c.attendanceSemester;
      return {
        name: c.name,
        total: c.studentCount,
        laki: c.maleCount || 0,
        perempuan: c.femaleCount || 0,
        hadir: att?.present || 0,
        tidakHadir: (att?.sick || 0) + (att?.permit || 0) + (att?.absent || 0),
        attendanceRate: att?.attendanceRate ?? 0,
      };
    });
  }, [portal, attendanceScope]);

  const classScheduleCounts = useMemo(() => {
    const map = new Map<string, number>();
    if (!portal) return map;
    for (const s of portal.schedules) {
      map.set(s.classId, (map.get(s.classId) || 0) + 1);
    }
    return map;
  }, [portal]);

  const teacherScheduleCounts = useMemo(() => {
    const map = new Map<string, number>();
    if (!portal) return map;
    for (const s of portal.schedules) {
      map.set(s.teacherId, (map.get(s.teacherId) || 0) + 1);
    }
    return map;
  }, [portal]);

  // Available subjects prioritized for selected class
  const sortedSubjectsForClass = useMemo(() => {
    if (!portal) return [];
    const assignedSubjIds = new Set(
      portal.assignments.filter((a) => a.classId === classId).map((a) => a.subjectId)
    );
    return [...portal.subjects].sort((a, b) => {
      const aIn = assignedSubjIds.has(a.id) ? 0 : 1;
      const bIn = assignedSubjIds.has(b.id) ? 0 : 1;
      if (aIn !== bIn) return aIn - bIn;
      return a.name.localeCompare(b.name, 'id');
    });
  }, [portal, classId]);

  const schoolName =
    schoolOverride?.schoolName || portal?.settings?.schoolName || 'SMAS KRISTEN AMAHAI';
  const schoolLogo = schoolOverride?.logoUrl || portal?.settings?.logoUrl || '';
  const schoolLocation =
    schoolOverride?.location || portal?.settings?.location || 'Amahai, Maluku Tengah, Maluku';
  const schoolAddress =
    schoolOverride?.address || portal?.settings?.address || schoolLocation;
  const principalName =
    schoolOverride?.principalName ||
    portal?.settings?.principalName ||
    'JACOBA N. PASANEA, S.Pd.,Gr';
  const activeYearName = portal?.activeYear?.name || '2025/2026';
  const activeSemesterName = portal?.activeSemester?.name || 'Ganjil';
  const isGradingOpen = portal?.activeSemester?.isGradingOpen ?? true;

  const buildExportSchool = (): SchoolSettings =>
    ({
      schoolName,
      address: schoolAddress,
      location: schoolLocation,
      principalName,
      principalNip: schoolOverride?.principalNip || '',
      npsn: schoolOverride?.npsn || '',
      logoUrl: schoolLogo,
      documentCity: schoolOverride?.documentCity || 'Amahai',
      reportDate: schoolOverride?.reportDate || '',
    }) as SchoolSettings;

  const handlePrintJournals = async () => {
    if (!portal) return;
    const classObj = portal.classes.find((c) => c.id === logClassFilter);
    const teacherObj = portal.teachers.find((t) => t.id === logTeacherFilter);
    await downloadJournalsPdf(buildExportSchool(), filteredJournals, {
      yearName: activeYearName,
      semesterName: activeSemesterName,
      dateLabel: logDateFilter ? formatDateId(logDateFilter) : 'Semua Tanggal',
      classLabel: classObj ? `Kelas ${classObj.name}` : 'Semua Kelas',
      teacherLabel: teacherObj ? teacherObj.fullName : 'Semua Guru',
    });
    notify('success', 'Rekap Jurnal Mengajar PDF berhasil diunduh');
  };

  const buildAttendanceExportMeta = () => {
    const classObj = portal?.classes.find((c) => c.id === attClassFilter);
    const teacherObj = portal?.teachers.find((t) => t.id === attTeacherFilter);
    const periodLabel =
      attDateFrom && attDateTo
        ? `${attDateFrom} s.d. ${attDateTo}`
        : attDateFrom
          ? `Mulai ${attDateFrom}`
          : attDateTo
            ? `Sampai ${attDateTo}`
            : `Semester ${activeSemesterName}`;
    return {
      yearName: activeYearName,
      semesterName: activeSemesterName,
      classLabel: classObj ? `Kelas ${classObj.name}` : 'Semua Kelas',
      teacherLabel: teacherObj ? teacherObj.fullName : 'Semua Guru',
      periodLabel,
    };
  };

  const handlePrintAttendancePdf = async () => {
    if (filteredAttendanceRows.length === 0) return;
    await downloadStudentAttendancePdf(
      buildExportSchool(),
      filteredAttendanceRows,
      buildAttendanceExportMeta()
    );
    notify('success', 'Laporan Kehadiran Murid PDF berhasil diunduh');
  };

  const handleExportAttendanceXlsx = async () => {
    if (filteredAttendanceRows.length === 0) return;
    await exportStudentAttendanceXlsx(
      buildExportSchool(),
      filteredAttendanceRows,
      buildAttendanceExportMeta()
    );
    notify('success', 'Laporan Kehadiran Murid Excel berhasil diunduh');
  };

  // Shared interactive operational modules (Jadwal + Input Jurnal + Riwayat Jurnal)
  const operationalModules = loading ? (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl h-96 animate-pulse" />
      <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl h-96 animate-pulse" />
    </div>
  ) : (
    <div className="space-y-6">
      {/* Main 2-Column Workspace: Schedule (Left) + Journal Input (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT: JADWAL PELAJARAN */}
        <section
          id="jadwal-pelajaran"
          className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden scroll-mt-20"
        >
          <div className="px-5 py-4 border-b border-slate-200 flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
                  <CalendarDays className="w-4 h-4 text-[#C69214]" />
                  Jadwal Pelajaran
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Klik Isi Jurnal pada baris jadwal untuk mengisi kelas, mata pelajaran, dan guru secara otomatis.
                </p>
              </div>

              {canManageSchedules && (
                <button
                  type="button"
                  onClick={() => setShowAddSchedule((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Jadwal
                </button>
              )}
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  aria-label="Cari guru, mata pelajaran, atau ruang"
                  value={scheduleSearch}
                  onChange={(e) => setScheduleSearch(e.target.value)}
                  placeholder="Cari guru, mata pelajaran, atau ruang..."
                  className="w-full pl-8 pr-8 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:border-[#0B1F3A]"
                />
                {scheduleSearch && (
                  <button
                    type="button"
                    onClick={() => setScheduleSearch('')}
                    aria-label="Hapus pencarian jadwal"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <select
                aria-label="Filter kelas jadwal"
                value={scheduleClassFilter}
                onChange={(e) => setScheduleClassFilter(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 shrink-0"
              >
                <option value="">Semua Kelas</option>
                {portal?.classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    Kelas {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Day Filter Tabs */}
          <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 overflow-x-auto">
            <div className="flex items-center gap-1.5">
              {DAYS.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setSelectedDay(d.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    selectedDay === d.id
                      ? 'bg-[#0B1F3A] text-[#F3D58D]'
                      : 'text-slate-600 hover:bg-white hover:text-[#0B1F3A]'
                  }`}
                >
                  {d.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setSelectedDay(0)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  selectedDay === 0
                    ? 'bg-[#0B1F3A] text-[#F3D58D]'
                    : 'text-slate-600 hover:bg-white hover:text-[#0B1F3A]'
                }`}
              >
                Semua Hari
              </button>
            </div>

            <span className="text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap shrink-0 pl-2">
              {filteredSchedules.length} slot
            </span>
          </div>

          {/* Admin Add Schedule Form */}
          {canManageSchedules && showAddSchedule && (
            <form
              onSubmit={handleAddSchedule}
              className="p-4 bg-[#FDF9EF] border-b border-amber-200 space-y-3 text-xs"
            >
              <p className="font-bold text-[#0B1F3A]">Tambah Slot Jadwal Pelajaran</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-slate-600 mb-1">Hari</label>
                  <select
                    value={newSchDay}
                    onChange={(e) => setNewSchDay(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                  >
                    {DAYS.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Jam Ke-</label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={newSchPeriod}
                    onChange={(e) => setNewSchPeriod(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Mulai</label>
                  <input
                    type="time"
                    value={newSchStart}
                    onChange={(e) => setNewSchStart(e.target.value)}
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Selesai</label>
                  <input
                    type="time"
                    value={newSchEnd}
                    onChange={(e) => setNewSchEnd(e.target.value)}
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-slate-600 mb-1">Kelas</label>
                  <select
                    value={newSchClass}
                    onChange={(e) => setNewSchClass(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                  >
                    {portal?.classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Mata Pelajaran</label>
                  <select
                    value={newSchSubject}
                    onChange={(e) => setNewSchSubject(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                  >
                    {portal?.subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Guru Pengampu</label>
                  <select
                    value={newSchTeacher}
                    onChange={(e) => setNewSchTeacher(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                  >
                    {portal?.teachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.fullName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <input
                  type="text"
                  value={newSchRoom}
                  onChange={(e) => setNewSchRoom(e.target.value)}
                  placeholder="Ruang kelas (opsional, mis. Lab IPA / Ruang XII-IPA)"
                  className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                />
                <button
                  type="button"
                  onClick={() => setShowAddSchedule(false)}
                  className="px-3 py-1.5 border border-slate-300 bg-white rounded-lg text-slate-600 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingSchedule}
                  className="px-4 py-1.5 font-semibold text-white bg-[#0B1F3A] rounded-lg disabled:opacity-60 cursor-pointer"
                >
                  {savingSchedule ? 'Menyimpan...' : 'Simpan Jadwal'}
                </button>
              </div>
            </form>
          )}

          {/* Schedule Table */}
          {filteredSchedules.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <p className="text-xs text-slate-500">
                Tidak ada jadwal pelajaran untuk filter hari, kelas, atau kata kunci yang dipilih.
              </p>
              {(scheduleClassFilter || scheduleSearch || selectedDay !== 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setScheduleClassFilter('');
                    setScheduleSearch('');
                    setSelectedDay(0);
                  }}
                  className="text-xs font-semibold text-[#0B1F3A] underline underline-offset-4 cursor-pointer"
                >
                  Tampilkan seluruh jadwal mingguan
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[580px]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                  <tr>
                    {selectedDay === 0 && <th className="py-2.5 px-3.5">Hari</th>}
                    <th className="py-2.5 px-3.5 whitespace-nowrap">Jam / Waktu</th>
                    <th className="py-2.5 px-3.5">Kelas</th>
                    <th className="py-2.5 px-3.5">Mata Pelajaran</th>
                    <th className="py-2.5 px-3.5">Guru Pengampu</th>
                    <th className="py-2.5 px-3.5 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSchedules.map((sch) => {
                    const isSelected = scheduleId === sch.id;
                    return (
                      <tr
                        key={sch.id}
                        className={`border-b border-slate-100 transition-colors ${
                          isSelected ? 'bg-[#FDF9EF]' : 'hover:bg-slate-50'
                        }`}
                      >
                        {selectedDay === 0 && (
                          <td className="py-2.5 px-3.5 font-semibold text-[#0B1F3A] whitespace-nowrap">
                            {sch.dayName}
                          </td>
                        )}
                        <td className="py-2.5 px-3.5 whitespace-nowrap">
                          <div className="font-mono font-semibold text-[#0B1F3A] tabular-nums">
                            {sch.startTime}–{sch.endTime}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Jam {sch.periodNumber} · {sch.room || `Ruang ${sch.className}`}
                          </div>
                        </td>
                        <td className="py-2.5 px-3.5 font-bold text-[#0B1F3A] whitespace-nowrap">
                          {sch.className}
                        </td>
                        <td className="py-2.5 px-3.5">
                          <div className="font-medium text-slate-900">{sch.subjectName}</div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {sch.subjectCode}
                          </div>
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-700">{sch.teacherName}</td>
                        <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handlePickSchedule(sch)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-[#0B1F3A] hover:bg-[#132C4E] text-white rounded-md cursor-pointer"
                            >
                              <ClipboardEdit className="w-3 h-3" />
                              Isi Jurnal
                            </button>
                            {canManageSchedules && (
                              <button
                                type="button"
                                onClick={() => handleDeleteSchedule(sch.id)}
                                title="Hapus jadwal"
                                className="p-1.5 text-slate-400 hover:text-red-600 rounded-md cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* RIGHT: FORM INPUT JURNAL MENGAJAR */}
        <section
          id="input-jurnal"
          className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden scroll-mt-20"
        >
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/60">
            <h2 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
              <BookOpenCheck className="w-4 h-4 text-[#C69214]" />
              Input Jurnal Mengajar
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Catat pelaksanaan pembelajaran, materi, dan kehadiran murid secara langsung.
            </p>
          </div>

          <form onSubmit={handleSubmitJournal} className="p-5 space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Tanggal Mengajar</label>
                <input
                  type="date"
                  value={journalDate}
                  onChange={(e) => setJournalDate(e.target.value)}
                  required
                  className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#0B1F3A]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Jam Pelajaran</label>
                <input
                  type="text"
                  value={periodLabel}
                  onChange={(e) => setPeriodLabel(e.target.value)}
                  placeholder="Mis. Jam 1–2 (07:30–09:00)"
                  required
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#0B1F3A]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Kelas</label>
                <select
                  value={classId}
                  onChange={(e) => handleClassSubjectChange(e.target.value, subjectId)}
                  required
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#0B1F3A]"
                >
                  <option value="">-- Pilih Kelas --</option>
                  {portal?.classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.studentCount} murid)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Mata Pelajaran</label>
                <select
                  value={subjectId}
                  onChange={(e) => handleClassSubjectChange(classId, e.target.value)}
                  required
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#0B1F3A]"
                >
                  <option value="">-- Pilih Mata Pelajaran --</option>
                  {sortedSubjectsForClass.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Guru Pengampu (Urut Abjad A–Z)
              </label>
              <select
                value={teacherId}
                onChange={(e) => setTeacherId(e.target.value)}
                required
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#0B1F3A]"
              >
                <option value="">-- Pilih Nama Guru --</option>
                {portal?.teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.fullName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Materi / Pokok Bahasan <span className="text-red-600">*</span>
              </label>
              <input
                ref={topicInputRef}
                type="text"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Contoh: Persamaan Linear Dua Variabel & Latihan Soal"
                required
                minLength={3}
                maxLength={300}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#0B1F3A]"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Kegiatan Pembelajaran & Capaian
              </label>
              <textarea
                rows={2}
                value={activities}
                onChange={(e) => setActivities(e.target.value)}
                placeholder="Ringkasan metode belajar, diskusi kelompok, praktikum, atau penugasan..."
                maxLength={1000}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#0B1F3A]"
              />
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-[#0B1F3A] block">
                    Absensi Murid {selectedClassObj ? `Kelas ${selectedClassObj.name}` : ''}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Pilih status tiap murid: H (Hadir), S (Sakit), I (Izin), A (Alpa).
                  </span>
                </div>
                {studentsInSelectedClass.length > 0 && (
                  <button
                    type="button"
                    onClick={resetAllStudentsPresent}
                    className="text-[11px] font-semibold text-[#0B1F3A] hover:text-[#966B0B] underline underline-offset-2 shrink-0 cursor-pointer"
                  >
                    Semua Hadir
                  </button>
                )}
              </div>

              {/* Live Auto-Computed Attendance Summary Strip */}
              <div className="grid grid-cols-4 gap-2 text-center">
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 py-1.5 px-1">
                  <span className="block text-[10px] font-medium text-emerald-800">Hadir (H)</span>
                  <span className="font-mono text-sm font-bold tabular-nums text-emerald-700">
                    {attendanceTotals.present}
                  </span>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 py-1.5 px-1">
                  <span className="block text-[10px] font-medium text-amber-800">Sakit (S)</span>
                  <span className="font-mono text-sm font-bold tabular-nums text-amber-700">
                    {attendanceTotals.sick}
                  </span>
                </div>
                <div className="rounded-lg border border-blue-200 bg-blue-50/70 py-1.5 px-1">
                  <span className="block text-[10px] font-medium text-blue-800">Izin (I)</span>
                  <span className="font-mono text-sm font-bold tabular-nums text-blue-700">
                    {attendanceTotals.permit}
                  </span>
                </div>
                <div className="rounded-lg border border-red-200 bg-red-50/70 py-1.5 px-1">
                  <span className="block text-[10px] font-medium text-red-800">Alpa (A)</span>
                  <span className="font-mono text-sm font-bold tabular-nums text-red-700">
                    {attendanceTotals.absent}
                  </span>
                </div>
              </div>

              {/* Per-Student Attendance Roster for Selected Class */}
              {!classId ? (
                <div className="p-4 text-center text-[11px] text-slate-500 border border-dashed border-slate-300 rounded-lg bg-slate-50">
                  Pilih kelas terlebih dahulu untuk menampilkan daftar murid dan mengisi kehadiran.
                </div>
              ) : studentsInSelectedClass.length === 0 ? (
                <div className="p-4 text-center text-[11px] text-slate-500 border border-slate-200 rounded-lg bg-slate-50">
                  Belum ada data murid aktif pada kelas {selectedClassObj?.name || 'ini'}.
                </div>
              ) : (
                <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
                  <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px] text-slate-600 font-medium">
                    <span>Daftar Murid ({studentsInSelectedClass.length} orang · A–Z)</span>
                    <span className="font-mono">H · S · I · A</span>
                  </div>
                  <ul className="max-h-[250px] overflow-y-auto divide-y divide-slate-100">
                    {studentsInSelectedClass.map((st, idx) => {
                      const currentStatus: AttendanceStatus = studentAttendanceMap[st.id] || 'H';
                      return (
                        <li
                          key={st.id}
                          className={`px-3 py-2 flex items-center justify-between gap-2 transition-colors ${
                            currentStatus !== 'H' ? 'bg-[#FDF9EF]' : 'hover:bg-slate-50/70'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono text-[10px] tabular-nums text-slate-400 w-5 shrink-0">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className="text-xs font-medium text-slate-900 truncate">
                              {st.fullName}
                            </span>
                            <span className="text-[10px] font-mono text-slate-400 shrink-0">
                              ({st.gender})
                            </span>
                          </div>

                          <div className="inline-flex items-center gap-1 shrink-0" role="radiogroup" aria-label={`Kehadiran ${st.fullName}`}>
                            {(
                              [
                                { code: 'H', active: 'bg-emerald-600 text-white border-emerald-600' },
                                { code: 'S', active: 'bg-amber-500 text-white border-amber-500' },
                                { code: 'I', active: 'bg-blue-600 text-white border-blue-600' },
                                { code: 'A', active: 'bg-red-600 text-white border-red-600' },
                              ] as Array<{ code: AttendanceStatus; active: string }>
                            ).map((opt) => {
                              const isSelected = currentStatus === opt.code;
                              return (
                                <button
                                  key={opt.code}
                                  type="button"
                                  onClick={() => setStudentStatus(st.id, opt.code)}
                                  aria-pressed={isSelected}
                                  className={`w-7 h-6 text-[11px] font-mono font-bold rounded border transition-colors cursor-pointer ${
                                    isSelected
                                      ? opt.active
                                      : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400 hover:text-slate-800'
                                  }`}
                                >
                                  {opt.code}
                                </button>
                              );
                            })}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {attendanceTotals.nonPresentNames.length > 0 && (
                <div className="px-3 py-2 rounded-lg bg-[#FDF9EF] border border-amber-200/80 text-[11px] text-slate-700 leading-relaxed">
                  <span className="font-semibold text-[#0B1F3A]">Tidak hadir: </span>
                  {attendanceTotals.nonPresentNames
                    .map(
                      (x) =>
                        `${x.name} (${x.status === 'S' ? 'Sakit' : x.status === 'I' ? 'Izin' : 'Alpa'})`
                    )
                    .join(', ')}
                </div>
              )}
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Catatan / Kendala (Opsional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Contoh: Murid atas nama ... izin dispensasi OSIS"
                maxLength={500}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#0B1F3A]"
              />
            </div>

            <button
              type="submit"
              disabled={savingJournal}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-[#0B1F3A] hover:bg-[#132C4E] disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4 text-[#E6C36A]" />
              {savingJournal ? 'Menyimpan Jurnal...' : 'Simpan Jurnal Mengajar'}
            </button>
          </form>
        </section>
      </div>

      {/* BOTTOM: RIWAYAT JURNAL MENGAJAR */}
      <section
        id="riwayat-jurnal"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden scroll-mt-20"
      >
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#C69214]" />
              Riwayat Jurnal Mengajar
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Catatan pembelajaran tersimpan permanen di database sekolah · Menampilkan{' '}
              <span className="font-mono tabular-nums font-medium text-slate-700">
                {filteredJournals.length}
              </span>{' '}
              entri.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 text-xs text-slate-500">
              <Filter className="w-3.5 h-3.5" />
            </div>
            <input
              type="date"
              aria-label="Filter tanggal jurnal"
              value={logDateFilter}
              onChange={(e) => setLogDateFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
            />
            <select
              aria-label="Filter kelas riwayat jurnal"
              value={logClassFilter}
              onChange={(e) => setLogClassFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Semua Kelas</option>
              {portal?.classes.map((c) => (
                <option key={c.id} value={c.id}>
                  Kelas {c.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter guru riwayat jurnal"
              value={logTeacherFilter}
              onChange={(e) => setLogTeacherFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white max-w-[220px]"
            >
              <option value="">Semua Guru</option>
              {portal?.teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.fullName}
                </option>
              ))}
            </select>
            {(logDateFilter || logClassFilter || logTeacherFilter) && (
              <button
                type="button"
                onClick={() => {
                  setLogDateFilter('');
                  setLogClassFilter('');
                  setLogTeacherFilter('');
                }}
                className="px-2.5 py-1.5 text-xs text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                Reset
              </button>
            )}
            {filteredJournals.length > 0 && (
              <button
                type="button"
                onClick={handlePrintJournals}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0B1F3A] border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Cetak Rekap PDF
              </button>
            )}
          </div>
        </div>

        {filteredJournals.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            Belum ada jurnal mengajar yang tercatat untuk filter ini. Gunakan formulir Input Jurnal di atas untuk mencatat pembelajaran pertama.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                  <th className="py-2.5 px-4 whitespace-nowrap">Tanggal & Jam</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Kelas</th>
                  <th className="py-2.5 px-4">Mata Pelajaran & Guru</th>
                  <th className="py-2.5 px-4">Materi & Kegiatan</th>
                  <th className="py-2.5 px-4 text-center whitespace-nowrap">
                    Kehadiran (H/S/I/A)
                  </th>
                  <th className="py-2.5 px-4">Catatan</th>
                  {mode === 'workspace' && <th className="py-2.5 px-4 text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody>
                {filteredJournals.map((j) => {
                  const canDelete =
                    mode === 'workspace' &&
                    user &&
                    (user.role === 'admin' || (user.teacherId && user.teacherId === j.teacherId));
                  return (
                    <tr
                      key={j.id}
                      className="border-b border-slate-100 hover:bg-slate-50 align-top"
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono font-semibold text-[#0B1F3A] tabular-nums">
                          {j.journalDate}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {j.dayName} · {j.periodLabel}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-bold text-[#0B1F3A] whitespace-nowrap">
                        {j.className}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{j.subjectName}</div>
                        <div className="text-[11px] text-slate-600">{j.teacherName}</div>
                      </td>
                      <td className="py-3 px-4 max-w-sm">
                        <div className="font-medium text-slate-900">{j.topic}</div>
                        {j.activities && (
                          <p className="text-[11px] text-slate-600 mt-0.5 line-clamp-2">
                            {j.activities}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <div className="font-mono tabular-nums">
                          <span className="text-emerald-700 font-semibold">{j.presentCount}</span>
                          <span className="text-slate-300 mx-1">/</span>
                          <span className="text-amber-700">{j.sickCount}</span>
                          <span className="text-slate-300 mx-1">/</span>
                          <span className="text-blue-700">{j.permitCount}</span>
                          <span className="text-slate-300 mx-1">/</span>
                          <span className="text-red-700">{j.absentCount}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-600 max-w-[240px] space-y-1">
                        {j.studentAttendances &&
                          j.studentAttendances.some((a) => a.status !== 'H') && (
                            <p className="text-[11px] text-slate-700 leading-snug">
                              {j.studentAttendances
                                .filter((a) => a.status !== 'H')
                                .map(
                                  (a) =>
                                    `${a.studentName} (${
                                      a.status === 'S'
                                        ? 'Sakit'
                                        : a.status === 'I'
                                          ? 'Izin'
                                          : 'Alpa'
                                    })`
                                )
                                .join(', ')}
                            </p>
                          )}
                        <div>{j.notes || (j.studentAttendances?.some((a) => a.status !== 'H') ? '' : '—')}</div>
                      </td>
                      {mode === 'workspace' && (
                        <td className="py-3 px-4 text-right">
                          {canDelete ? (
                            <button
                              type="button"
                              onClick={() => handleDeleteJournal(j.id)}
                              title="Hapus jurnal"
                              className="p-1.5 text-slate-400 hover:text-red-600 rounded-md cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* COMPLETE PER-STUDENT ATTENDANCE REPORT */}
      <section
        id="laporan-kehadiran"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden scroll-mt-20"
      >
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-[#C69214]" />
              Laporan Kehadiran Murid Lengkap
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Rekap kehadiran per nama murid berdasarkan absensi jurnal mengajar TA{' '}
              {activeYearName} Semester {activeSemesterName} · Menampilkan{' '}
              <span className="font-mono tabular-nums font-medium text-slate-700">
                {displayedAttSummary.students}
              </span>{' '}
              murid.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={filteredAttendanceRows.length === 0}
              onClick={handlePrintAttendancePdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0B1F3A] border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Cetak PDF
            </button>
            <button
              type="button"
              disabled={filteredAttendanceRows.length === 0}
              onClick={handleExportAttendanceXlsx}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#E6C36A]" />
              Ekspor Excel
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="Cari nama murid pada laporan kehadiran"
              value={attStudentSearch}
              onChange={(e) => setAttStudentSearch(e.target.value)}
              placeholder="Cari nama murid..."
              className="w-full pl-8 pr-7 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:border-[#0B1F3A]"
            />
            {attStudentSearch && (
              <button
                type="button"
                onClick={() => setAttStudentSearch('')}
                aria-label="Hapus pencarian murid"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            aria-label="Filter kelas laporan kehadiran"
            value={attClassFilter}
            onChange={(e) => setAttClassFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="">Semua Kelas</option>
            {portal?.classes.map((c) => (
              <option key={c.id} value={c.id}>
                Kelas {c.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter guru laporan kehadiran"
            value={attTeacherFilter}
            onChange={(e) => setAttTeacherFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white max-w-[220px]"
          >
            <option value="">Semua Guru</option>
            {portal?.teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.fullName}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1.5 text-xs">
            <input
              type="date"
              aria-label="Dari tanggal laporan kehadiran"
              title="Dari tanggal"
              value={attDateFrom}
              onChange={(e) => setAttDateFrom(e.target.value)}
              className="px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
            />
            <span className="text-slate-400">s.d.</span>
            <input
              type="date"
              aria-label="Sampai tanggal laporan kehadiran"
              title="Sampai tanggal"
              value={attDateTo}
              onChange={(e) => setAttDateTo(e.target.value)}
              className="px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
            />
          </div>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 pl-1 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={attOnlyAbsent}
              onChange={(e) => setAttOnlyAbsent(e.target.checked)}
              className="rounded border-slate-300 text-[#0B1F3A] focus:ring-[#0B1F3A]"
            />
            Hanya ada ketidakhadiran
          </label>

          {(attClassFilter ||
            attTeacherFilter ||
            attDateFrom ||
            attDateTo ||
            attStudentSearch ||
            attOnlyAbsent) && (
            <button
              type="button"
              onClick={() => {
                setAttClassFilter('');
                setAttTeacherFilter('');
                setAttDateFrom('');
                setAttDateTo('');
                setAttStudentSearch('');
                setAttOnlyAbsent(false);
              }}
              className="px-2.5 py-1.5 text-xs text-slate-600 border border-slate-200 hover:bg-white rounded-lg cursor-pointer"
            >
              Reset
            </button>
          )}
        </div>

        {/* Compact Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200 bg-white text-xs">
          <div className="px-4 py-3">
            <p className="text-[11px] text-slate-500">Total Sesi Tercatat</p>
            <p className="text-base font-mono font-bold tabular-nums text-[#0B1F3A] mt-0.5">
              {displayedAttSummary.totalSessions}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[11px] text-slate-500">Hadir (H)</p>
            <p className="text-base font-mono font-bold tabular-nums text-emerald-700 mt-0.5">
              {displayedAttSummary.present}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[11px] text-slate-500">Sakit (S)</p>
            <p className="text-base font-mono font-bold tabular-nums text-amber-700 mt-0.5">
              {displayedAttSummary.sick}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[11px] text-slate-500">Izin (I)</p>
            <p className="text-base font-mono font-bold tabular-nums text-blue-700 mt-0.5">
              {displayedAttSummary.permit}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[11px] text-slate-500">Alpa (A)</p>
            <p className="text-base font-mono font-bold tabular-nums text-red-700 mt-0.5">
              {displayedAttSummary.absent}
            </p>
          </div>
          <div className="px-4 py-3 bg-[#FDF9EF]">
            <p className="text-[11px] text-slate-600">Rata-rata Kehadiran</p>
            <p className="text-base font-mono font-bold tabular-nums text-[#0B1F3A] mt-0.5">
              {displayedAttSummary.rate !== null ? `${displayedAttSummary.rate.toFixed(1)}%` : '—'}
            </p>
          </div>
        </div>

        {/* Student Attendance Table */}
        {attReportLoading ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Memuat laporan kehadiran per nama murid...
          </div>
        ) : filteredAttendanceRows.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            Tidak ada data murid yang sesuai dengan filter laporan kehadiran saat ini.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 z-10">
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                  <th className="py-2.5 px-3 text-center w-10">No</th>
                  <th className="py-2.5 px-4">Nama Murid</th>
                  <th className="py-2.5 px-2 text-center w-10">JK</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">Kelas</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">Sesi</th>
                  <th className="py-2.5 px-3 text-center text-emerald-700">H</th>
                  <th className="py-2.5 px-3 text-center text-amber-700">S</th>
                  <th className="py-2.5 px-3 text-center text-blue-700">I</th>
                  <th className="py-2.5 px-3 text-center text-red-700">A</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">% Hadir</th>
                  <th className="py-2.5 px-4">Rincian Ketidakhadiran</th>
                </tr>
              </thead>
              <tbody>
                {filteredAttendanceRows.map((r, idx) => {
                  const pct = r.attendanceRate;
                  const barColor =
                    pct === null
                      ? 'bg-slate-200'
                      : pct >= 90
                        ? 'bg-emerald-600'
                        : pct >= 75
                          ? 'bg-[#C69214]'
                          : 'bg-red-600';
                  return (
                    <tr
                      key={r.studentId}
                      className="border-b border-slate-100 hover:bg-slate-50/80 align-top"
                    >
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-400">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-[#0B1F3A] whitespace-nowrap">
                        {r.studentName}
                      </td>
                      <td className="py-2.5 px-2 text-center font-mono text-slate-500">
                        {r.gender}
                      </td>
                      <td className="py-2.5 px-3 text-center font-semibold text-slate-700 whitespace-nowrap">
                        {r.className}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-700">
                        {r.totalSessions}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums font-semibold text-emerald-700">
                        {r.presentCount}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-amber-700">
                        {r.sickCount}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-blue-700">
                        {r.permitCount}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-red-700">
                        {r.absentCount}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {pct !== null ? (
                          <div className="flex flex-col items-center gap-1">
                            <span className="font-mono tabular-nums font-semibold text-[#0B1F3A]">
                              {pct.toFixed(1)}%
                            </span>
                            <div className="w-16 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className={`h-full ${barColor}`}
                                style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                              />
                            </div>
                          </div>
                        ) : (
                          <span className="block text-center text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-[11px] text-slate-600 max-w-sm">
                        {r.absenceDetails.length > 0 ? (
                          <ul className="space-y-0.5">
                            {r.absenceDetails.map((d, dIdx) => (
                              <li key={`${d.journalId}-${dIdx}`} className="leading-snug">
                                <span className="font-mono text-slate-700">{d.journalDate}</span>
                                {' · '}
                                <span
                                  className={
                                    d.status === 'S'
                                      ? 'font-semibold text-amber-700'
                                      : d.status === 'I'
                                        ? 'font-semibold text-blue-700'
                                        : 'font-semibold text-red-700'
                                  }
                                >
                                  {d.status === 'S'
                                    ? 'Sakit'
                                    : d.status === 'I'
                                      ? 'Izin'
                                      : 'Alpa'}
                                </span>
                                {' · '}
                                <span className="text-slate-700">{d.subjectName}</span>
                                <span className="text-slate-400"> ({d.teacherName})</span>
                              </li>
                            ))}
                          </ul>
                        ) : r.totalSessions > 0 ? (
                          <span className="text-emerald-700">Hadir penuh</span>
                        ) : (
                          <span className="text-slate-400">Belum ada sesi absensi</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-[#EEF2F8] border-t border-slate-300 font-bold text-[#0B1F3A]">
                  <td className="py-2.5 px-3" />
                  <td className="py-2.5 px-4" colSpan={3}>
                    TOTAL KESELURUHAN ({displayedAttSummary.students} Murid)
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono tabular-nums">
                    {displayedAttSummary.totalSessions}
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono tabular-nums text-emerald-800">
                    {displayedAttSummary.present}
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono tabular-nums text-amber-800">
                    {displayedAttSummary.sick}
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono tabular-nums text-blue-800">
                    {displayedAttSummary.permit}
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono tabular-nums text-red-800">
                    {displayedAttSummary.absent}
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono tabular-nums">
                    {displayedAttSummary.rate !== null
                      ? `${displayedAttSummary.rate.toFixed(1)}%`
                      : '—'}
                  </td>
                  <td className="py-2.5 px-4 text-[11px] font-normal text-slate-600">
                    Data otomatis terbarui setiap kali jurnal mengajar disimpan.
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </div>
  );

  // Authenticated sidebar workspace view (compact, focused)
  if (mode === 'workspace') {
    return (
      <div className="space-y-6">
        <section className="bg-[#0B1F3A] text-white rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="flex items-center gap-4 min-w-0">
            <SchoolLogo src={schoolLogo} size="lg" className="border-[#C69214]/60 shrink-0" />
            <div className="min-w-0">
              <p className="text-xs text-[#E6C36A] font-medium">
                {schoolLocation} · TA {activeYearName} · Semester {activeSemesterName}
              </p>
              <h1 className="text-xl sm:text-2xl font-serif font-bold text-white mt-0.5 text-balance">
                Jadwal Pelajaran & Jurnal Mengajar Guru
              </h1>
              <p className="text-xs text-slate-300 mt-1">
                {formatDateId(todayIso)} · Pilih jadwal di sebelah kiri untuk mengisi jurnal mengajar harian secara cepat.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4 border-t lg:border-t-0 lg:border-l border-white/15 pt-4 lg:pt-0 lg:pl-6 shrink-0">
            <div>
              <p className="text-[11px] text-slate-300">Jadwal Hari Ini</p>
              <p className="text-xl font-mono font-bold tabular-nums text-white mt-0.5">
                {todayScheduleCount}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-300">Jurnal Hari Ini</p>
              <p className="text-xl font-mono font-bold tabular-nums text-[#E6C36A] mt-0.5">
                {todayJournalCount}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-300">Total Kelas</p>
              <p className="text-xl font-mono font-bold tabular-nums text-white mt-0.5">
                {portal?.classes.length || 6}
              </p>
            </div>
          </div>
        </section>

        {operationalModules}
      </div>
    );
  }

  // Public Homepage: Complete, dignified institutional frontpage for SMAS Kristen Amahai
  return (
    <div id="beranda" className="min-h-screen bg-[#F8FAFC] flex flex-col">
      {/* Clean 3-Zone Sticky Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand */}
          <a
            href="#beranda"
            className="flex items-center gap-3 whitespace-nowrap shrink-0 focus:outline-none"
          >
            <SchoolLogo src={schoolLogo} size="sm" className="border-[#C69214]/60" />
            <span className="text-base font-serif font-bold tracking-tight text-[#0B1F3A]">
              {schoolName}
            </span>
          </a>

          {/* Zone 2: Clean single-line navigation links */}
          <nav className="hidden lg:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a
              href="#beranda"
              className="hover:text-[#0B1F3A] transition-colors whitespace-nowrap shrink-0"
            >
              Beranda
            </a>
            <a
              href="#statistik-kelas"
              className="hover:text-[#0B1F3A] transition-colors whitespace-nowrap shrink-0"
            >
              Statistik
            </a>
            <a
              href="#jadwal-pelajaran"
              className="hover:text-[#0B1F3A] transition-colors whitespace-nowrap shrink-0"
            >
              Jadwal
            </a>
            <a
              href="#input-jurnal"
              className="hover:text-[#0B1F3A] transition-colors whitespace-nowrap shrink-0"
            >
              Input Jurnal
            </a>
            <a
              href="#tenaga-pendidik"
              className="hover:text-[#0B1F3A] transition-colors whitespace-nowrap shrink-0"
            >
              Pendidik
            </a>
          </nav>

          {/* Zone 3: 1 Primary CTA */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={onOpenLogin}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5 text-[#E6C36A]" />
              Masuk SIAKAD
            </button>
          </div>
        </div>
      </header>

      {/* Editorial Institutional Hero */}
      <section className="relative bg-[#071426] text-white overflow-hidden">
        {!heroImgFailed && (
          <img
            src={campusHeroImg}
            alt="Gedung sekolah SMAS Kristen Amahai di Amahai, Maluku Tengah"
            referrerPolicy="no-referrer"
            onError={() => setHeroImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover object-center opacity-45"
          />
        )}
        <div
          className="absolute inset-0 bg-gradient-to-r from-[#071426]/95 via-[#0B1F3A]/88 to-[#071426]/72"
          aria-hidden="true"
        />

        <div className="relative max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
            {/* Left Editorial Narrative */}
            <div className="lg:col-span-7 space-y-5">
              <p className="text-xs sm:text-[13px] font-medium text-[#E6C36A] tracking-wide">
                {schoolLocation} · Tahun Pelajaran {activeYearName} · Semester {activeSemesterName}
              </p>

              <h1 className="font-serif font-bold text-white leading-[1.12] tracking-tight text-[clamp(2rem,3.6vw,3.25rem)] text-balance">
                Portal Akademik, Jadwal & Jurnal {schoolName}
              </h1>

              <p className="text-sm sm:text-base text-slate-200 leading-relaxed max-w-[58ch]">
                Pusat informasi jadwal pelajaran harian, pencatatan jurnal mengajar guru, dan layanan Sistem Informasi Akademik terpadu bagi pendidik, wali kelas, dan pimpinan sekolah.
              </p>

              <div className="flex flex-wrap items-center gap-5 pt-1">
                <button
                  type="button"
                  onClick={() => scrollToSection('input-jurnal', true)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#071426] bg-[#E6C36A] hover:bg-[#D9A932] rounded-lg transition-colors cursor-pointer"
                >
                  <BookOpenCheck className="w-4 h-4" />
                  Isi Jurnal Hari Ini
                </button>

                <button
                  type="button"
                  onClick={() => scrollToSection('jadwal-pelajaran')}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-white hover:text-[#E6C36A] transition-colors cursor-pointer"
                >
                  Lihat Jadwal Pelajaran
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              <div className="pt-4 border-t border-white/15 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-300">
                <span>
                  Kepala Sekolah:{' '}
                  <strong className="font-semibold text-white">{principalName}</strong>
                </span>
                <span className="text-white/25 hidden sm:inline">|</span>
                <span>
                  Status Penilaian:{' '}
                  <strong className={isGradingOpen ? 'text-[#E6C36A] font-semibold' : 'text-slate-200 font-semibold'}>
                    {isGradingOpen ? 'Periode Aktif & Terbuka' : 'Periode Ditutup'}
                  </strong>
                </span>
              </div>
            </div>

            {/* Right Live Today Overview Panel */}
            <aside className="lg:col-span-5 bg-[#071426]/80 backdrop-blur-md border border-white/15 rounded-xl p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3 pb-4 border-b border-white/15">
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-[#E6C36A] font-semibold">
                    Agenda Hari Ini
                  </p>
                  <h2 className="text-base font-serif font-bold text-white mt-0.5">
                    {formatDateId(todayIso)}
                  </h2>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-300 shrink-0 pt-1">
                  {todayDayLabel} · {todayScheduleCount} slot
                </span>
              </div>

              {loading ? (
                <div className="py-8 text-xs text-slate-400">Memuat jadwal hari ini...</div>
              ) : todaySchedules.length === 0 ? (
                <div className="py-8 text-xs text-slate-300">
                  Tidak ada slot pelajaran terjadwal untuk hari {todayDayLabel}.
                </div>
              ) : (
                <ul className="divide-y divide-white/10">
                  {todaySchedules.slice(0, 4).map((sch) => (
                    <li
                      key={sch.id}
                      className="py-3 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono tabular-nums text-[#E6C36A] font-semibold">
                            {sch.startTime}
                          </span>
                          <span className="font-bold text-white">{sch.className}</span>
                          <span className="text-white/30">·</span>
                          <span className="text-slate-100 truncate">{sch.subjectName}</span>
                        </div>
                        <p className="text-[11px] text-slate-400 truncate mt-0.5">
                          {sch.teacherName}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handlePickSchedule(sch)}
                        className="text-[11px] font-semibold text-[#E6C36A] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Isi Jurnal →
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="pt-4 mt-1 border-t border-white/15 flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-300">
                  Jurnal tercatat hari ini:{' '}
                  <strong className="font-mono tabular-nums text-white">
                    {todayJournalCount}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDay(todayDayNum);
                    setScheduleClassFilter('');
                    setScheduleSearch('');
                    scrollToSection('jadwal-pelajaran');
                  }}
                  className="font-semibold text-[#E6C36A] hover:text-white transition-colors cursor-pointer"
                >
                  Lihat semua jadwal →
                </button>
              </div>
            </aside>
          </div>
        </div>
      </section>

      {/* Full-Width 4-Column Institutional Metrics Strip */}
      <section aria-label="Ringkasan statistik sekolah" className="bg-white border-b border-slate-200">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 lg:gap-0 lg:divide-x lg:divide-slate-200">
            <div className="lg:pr-8">
              <p className="text-xs font-medium text-slate-500">Rombongan Belajar</p>
              <p className="text-2xl sm:text-3xl font-mono font-bold tabular-nums text-[#0B1F3A] mt-1">
                {portal?.classes.length || 6}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                X-1, X-2, XI-IPA, XI-IPS, XII-IPA, XII-IPS
              </p>
            </div>

            <div className="lg:px-8">
              <p className="text-xs font-medium text-slate-500">Murid Terdaftar</p>
              <p className="text-2xl sm:text-3xl font-mono font-bold tabular-nums text-[#0B1F3A] mt-1">
                {totalStudents}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Peserta didik aktif TA {activeYearName}
              </p>
            </div>

            <div className="lg:px-8">
              <p className="text-xs font-medium text-slate-500">Tenaga Pendidik</p>
              <p className="text-2xl sm:text-3xl font-mono font-bold tabular-nums text-[#0B1F3A] mt-1">
                {portal?.teachers.length || 20}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {portal?.subjects.length || 20} mata pelajaran aktif terjadwal
              </p>
            </div>

            <div className="lg:pl-8">
              <p className="text-xs font-medium text-slate-500">Kehadiran Murid ({attendanceScope === 'today' ? 'Hari Ini' : 'Semester'})</p>
              <p className="text-2xl sm:text-3xl font-mono font-bold tabular-nums text-[#0B1F3A] mt-1">
                {activeAttendanceSummary.attendanceRate !== null
                  ? `${activeAttendanceSummary.attendanceRate}%`
                  : '—'}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {activeAttendanceSummary.journals > 0
                  ? `${activeAttendanceSummary.present} hadir · ${activeAttendanceSummary.sick}S/${activeAttendanceSummary.permit}I/${activeAttendanceSummary.absent}A (${activeAttendanceSummary.journals} jurnal)`
                  : `${todayScheduleCount} slot ${todayDayLabel} · belum ada jurnal tercatat`}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Operational Core + Class Statistics & Student Attendance Dashboard */}
      <main className="flex-1">
        {/* Dashboard Statistik Tiap Kelas & Kehadiran Murid */}
        <section
          id="statistik-kelas"
          className="bg-[#F8FAFC] border-b border-slate-200 py-10 scroll-mt-20"
        >
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#966B0B]">
                  Dashboard Statistik Sekolah
                </p>
                <h2 className="text-2xl font-serif font-bold text-[#0B1F3A] mt-1">
                  Statistik Tiap Kelas & Kehadiran Murid
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  Sebaran {totalStudents} murid ({totalMale} Laki-laki · {totalFemale} Perempuan) pada 6 kelas resmi beserta rekap kehadiran langsung dari jurnal mengajar guru.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setAttendanceScope('today')}
                    className={`px-3 py-1.5 rounded-md font-semibold transition-colors cursor-pointer ${
                      attendanceScope === 'today'
                        ? 'bg-[#0B1F3A] text-[#F3D58D]'
                        : 'text-slate-600 hover:text-[#0B1F3A]'
                    }`}
                  >
                    Kehadiran Hari Ini
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttendanceScope('semester')}
                    className={`px-3 py-1.5 rounded-md font-semibold transition-colors cursor-pointer ${
                      attendanceScope === 'semester'
                        ? 'bg-[#0B1F3A] text-[#F3D58D]'
                        : 'text-slate-600 hover:text-[#0B1F3A]'
                    }`}
                  >
                    Rekap Semester {activeSemesterName}
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              {/* Left: Interactive Recharts Visualization + Attendance Breakdown */}
              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div>
                    <h3 className="text-sm font-bold text-[#0B1F3A] flex items-center gap-2">
                      <BarChart3 className="w-4 h-4 text-[#C69214]" />
                      {statsChartMode === 'students'
                        ? 'Komposisi Murid per Kelas (L / P)'
                        : 'Rekap Kehadiran Murid per Kelas'}
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {statsChartMode === 'students'
                        ? 'Jumlah peserta didik laki-laki dan perempuan tiap kelas'
                        : `Data kehadiran tercatat (${attendanceScope === 'today' ? 'hari ini' : `semester ${activeSemesterName}`})`}
                    </p>
                  </div>

                  <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px] shrink-0">
                    <button
                      type="button"
                      onClick={() => setStatsChartMode('students')}
                      className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                        statsChartMode === 'students'
                          ? 'bg-white text-[#0B1F3A] shadow-xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Murid
                    </button>
                    <button
                      type="button"
                      onClick={() => setStatsChartMode('attendance')}
                      className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                        statsChartMode === 'attendance'
                          ? 'bg-white text-[#0B1F3A] shadow-xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Kehadiran
                    </button>
                  </div>
                </div>

                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={classStatsChartData}
                      margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis
                        dataKey="name"
                        tick={{ fontSize: 11, fill: '#334155', fontWeight: 600 }}
                        axisLine={{ stroke: '#CBD5E1' }}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: '#64748B' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={{
                          borderRadius: '8px',
                          border: '1px solid #E2E8F0',
                          fontSize: '12px',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      {statsChartMode === 'students' ? (
                        <>
                          <Bar dataKey="laki" name="Laki-laki (L)" stackId="a" fill="#0B1F3A" radius={[0, 0, 0, 0]} />
                          <Bar dataKey="perempuan" name="Perempuan (P)" stackId="a" fill="#C69214" radius={[4, 4, 0, 0]} />
                        </>
                      ) : (
                        <>
                          <Bar dataKey="hadir" name="Hadir" fill="#059669" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="tidakHadir" name="Sakit / Izin / Alpa" fill="#D97706" radius={[4, 4, 0, 0]} />
                        </>
                      )}
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                {/* Attendance Summary Footer Strip */}
                <div className="pt-4 border-t border-slate-100 grid grid-cols-4 gap-2 text-center">
                  <div className="bg-emerald-50/70 border border-emerald-100 rounded-lg py-2 px-1">
                    <p className="text-[11px] text-emerald-800 font-medium">Hadir</p>
                    <p className="text-base font-mono font-bold tabular-nums text-emerald-700">
                      {activeAttendanceSummary.present}
                    </p>
                  </div>
                  <div className="bg-amber-50/70 border border-amber-100 rounded-lg py-2 px-1">
                    <p className="text-[11px] text-amber-800 font-medium">Sakit</p>
                    <p className="text-base font-mono font-bold tabular-nums text-amber-700">
                      {activeAttendanceSummary.sick}
                    </p>
                  </div>
                  <div className="bg-blue-50/70 border border-blue-100 rounded-lg py-2 px-1">
                    <p className="text-[11px] text-blue-800 font-medium">Izin</p>
                    <p className="text-base font-mono font-bold tabular-nums text-blue-700">
                      {activeAttendanceSummary.permit}
                    </p>
                  </div>
                  <div className="bg-red-50/70 border border-red-100 rounded-lg py-2 px-1">
                    <p className="text-[11px] text-red-800 font-medium">Alpa</p>
                    <p className="text-base font-mono font-bold tabular-nums text-red-700">
                      {activeAttendanceSummary.absent}
                    </p>
                  </div>
                </div>
              </div>

              {/* Right: Per-Class Statistics & Attendance Table */}
              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#0B1F3A] flex items-center gap-2">
                      <UserCheck className="w-4 h-4 text-[#C69214]" />
                      Rincian Statistik & Kehadiran per Kelas
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Otomatis diperbarui setiap kali guru menyimpan jurnal mengajar dan absensi kelas.
                    </p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                    {activeAttendanceSummary.journals} jurnal
                  </span>
                </div>

                <div className="overflow-x-auto flex-1">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                        <th className="py-2.5 px-4">Kelas & Wali Kelas</th>
                        <th className="py-2.5 px-3 text-center whitespace-nowrap">Murid (L/P)</th>
                        <th className="py-2.5 px-3 text-center whitespace-nowrap">Mapel / Sesi</th>
                        <th className="py-2.5 px-3 text-center whitespace-nowrap">Kehadiran (H/S/I/A)</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">% Hadir</th>
                        <th className="py-2.5 px-4 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(portal?.classes || []).map((cls) => {
                        const att =
                          attendanceScope === 'today'
                            ? cls.attendanceToday
                            : cls.attendanceSemester;
                        const weeklySlots = classScheduleCounts.get(cls.id) || 0;
                        return (
                          <tr
                            key={cls.id}
                            className="border-b border-slate-100 hover:bg-slate-50/80 transition-colors"
                          >
                            <td className="py-3 px-4">
                              <div className="font-bold text-[#0B1F3A]">Kelas {cls.name}</div>
                              <div className="text-[11px] text-slate-500">
                                {cls.homeroomTeacherName || 'Wali kelas belum diatur'}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-center whitespace-nowrap">
                              <div className="font-mono font-bold tabular-nums text-[#0B1F3A]">
                                {cls.studentCount}
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                                {cls.maleCount}L · {cls.femaleCount}P
                              </div>
                            </td>
                            <td className="py-3 px-3 text-center font-mono tabular-nums whitespace-nowrap text-slate-700">
                              {cls.subjectCount} mapel · {weeklySlots} sesi
                            </td>
                            <td className="py-3 px-3 text-center font-mono tabular-nums whitespace-nowrap">
                              {att && att.journals > 0 ? (
                                <>
                                  <span className="text-emerald-700 font-semibold">{att.present}</span>
                                  <span className="text-slate-300 mx-0.5">/</span>
                                  <span className="text-amber-700">{att.sick}</span>
                                  <span className="text-slate-300 mx-0.5">/</span>
                                  <span className="text-blue-700">{att.permit}</span>
                                  <span className="text-slate-300 mx-0.5">/</span>
                                  <span className="text-red-700">{att.absent}</span>
                                </>
                              ) : (
                                <span className="text-slate-400 font-sans text-[11px]">
                                  Belum tercatat
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right whitespace-nowrap">
                              {att && att.attendanceRate !== null ? (
                                <div className="inline-flex flex-col items-end gap-1">
                                  <span className="font-mono font-bold tabular-nums text-emerald-700">
                                    {att.attendanceRate}%
                                  </span>
                                  <div className="w-16 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                    <div
                                      className="h-full bg-emerald-600 rounded-full"
                                      style={{ width: `${Math.min(100, att.attendanceRate)}%` }}
                                    />
                                  </div>
                                </div>
                              ) : (
                                <span className="font-mono text-slate-400">—</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleQuickJournalForClass(cls.id)}
                                  className="text-[11px] font-semibold text-[#0B1F3A] hover:text-[#966B0B] cursor-pointer"
                                >
                                  Catat Absen
                                </button>
                                <span className="text-slate-300">·</span>
                                <button
                                  type="button"
                                  onClick={() => handleViewClassSchedule(cls.id)}
                                  className="text-[11px] font-medium text-slate-600 hover:text-[#0B1F3A] cursor-pointer"
                                >
                                  Jadwal
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </section>

        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#966B0B]">
                Operasional Harian Sekolah
              </p>
              <h2 className="text-2xl font-serif font-bold text-[#0B1F3A] mt-1">
                Jadwal Pelajaran & Pencatatan Jurnal Mengajar
              </h2>
            </div>
            <p className="text-xs text-slate-600 max-w-md">
              Pilih hari atau cari nama guru pada tabel jadwal, lalu klik tombol Isi Jurnal untuk mencatat materi dan kehadiran kelas secara langsung.
            </p>
          </div>

          {operationalModules}
        </div>

        {/* Profil Rombongan Belajar & Wali Kelas */}
        <section
          id="profil-kelas"
          className="bg-white border-y border-slate-200 py-14 scroll-mt-20"
        >
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#966B0B]">
                  Struktur Rombongan Belajar
                </p>
                <h2 className="text-2xl sm:text-3xl font-serif font-bold text-[#0B1F3A] mt-1">
                  Profil Kelas & Wali Kelas Aktif
                </h2>
              </div>
              <p className="text-xs text-slate-600">
                Total{' '}
                <strong className="font-mono tabular-nums text-[#0B1F3A]">
                  {portal?.classes.length || 6}
                </strong>{' '}
                kelas resmi dengan{' '}
                <strong className="font-mono tabular-nums text-[#0B1F3A]">
                  {totalStudents}
                </strong>{' '}
                murid terdaftar pada Semester {activeSemesterName}.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {(portal?.classes || []).map((cls) => {
                const weeklySlots = classScheduleCounts.get(cls.id) || 0;
                return (
                  <article
                    key={cls.id}
                    className="border border-slate-200 rounded-xl p-5 bg-[#FAFBFD] hover:border-[#0B1F3A]/40 transition-colors flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-baseline justify-between gap-3">
                        <h3 className="text-xl font-serif font-bold text-[#0B1F3A]">
                          Kelas {cls.name}
                        </h3>
                        <span className="text-xs font-mono tabular-nums font-semibold text-[#966B0B]">
                          {cls.studentCount} murid
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        {formatTrackLabel(cls.track, cls.gradeLevel)}
                      </p>

                      <dl className="mt-4 pt-3 border-t border-slate-200 space-y-1.5 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <dt className="text-slate-500 shrink-0">Wali Kelas</dt>
                          <dd className="font-medium text-slate-900 text-right">
                            {cls.homeroomTeacherName || 'Belum ditetapkan'}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-slate-500">Jadwal Mingguan</dt>
                          <dd className="font-mono tabular-nums text-slate-800">
                            {weeklySlots} sesi
                          </dd>
                        </div>
                      </dl>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleViewClassSchedule(cls.id)}
                      className="inline-flex items-center justify-between pt-3 border-t border-slate-200 text-xs font-semibold text-[#0B1F3A] hover:text-[#966B0B] transition-colors cursor-pointer"
                    >
                      <span>Lihat Jadwal Kelas {cls.name}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* Lingkungan Pembelajaran & Layanan SIAKAD */}
        <section id="layanan-akademik" className="py-14 scroll-mt-20">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
              {/* Left Editorial Photography */}
              <figure className="lg:col-span-5 flex flex-col">
                <div className="flex-1 min-h-[280px] rounded-xl overflow-hidden bg-[#0B1F3A] border border-slate-200">
                  {!classroomImgFailed ? (
                    <img
                      src={classroomImg}
                      alt="Kegiatan belajar mengajar di kelas SMAS Kristen Amahai"
                      referrerPolicy="no-referrer"
                      onError={() => setClassroomImgFailed(true)}
                      className="w-full h-full object-cover object-center"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center p-8 text-center text-white">
                      <div className="space-y-2">
                        <GraduationCap className="w-10 h-10 text-[#E6C36A] mx-auto" />
                        <p className="font-serif text-lg font-bold">{schoolName}</p>
                        <p className="text-xs text-slate-300">{schoolLocation}</p>
                      </div>
                    </div>
                  )}
                </div>
                <figcaption className="text-xs text-slate-500 mt-3 leading-relaxed">
                  Pembelajaran tatap muka di ruang kelas {schoolName}, {schoolLocation} — didukung pencatatan jurnal dan evaluasi akademik berbasis data.
                </figcaption>
              </figure>

              {/* Right Numbered Architectural Overview */}
              <div className="lg:col-span-7 flex flex-col justify-between gap-6">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#966B0B]">
                    Layanan Sistem Informasi Akademik
                  </p>
                  <h2 className="text-2xl sm:text-3xl font-serif font-bold text-[#0B1F3A] mt-1">
                    Satu Portal Terpadu untuk Penilaian, Rapor, dan Pelaporan Sekolah
                  </h2>
                  <p className="text-sm text-slate-600 mt-2.5 leading-relaxed">
                    Selain jadwal pelajaran dan jurnal mengajar harian pada halaman utama, pendidik dan pimpinan sekolah dapat masuk ke ruang kerja SIAKAD untuk mengelola seluruh siklus administrasi akademik.
                  </p>
                </div>

                <ol className="divide-y divide-slate-200 border-y border-slate-200">
                  {SIAKAD_CAPABILITIES.map((cap) => (
                    <li
                      key={cap.num}
                      className="py-4 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4 items-baseline"
                    >
                      <span className="sm:col-span-1 font-mono text-xs font-bold text-[#966B0B] tabular-nums">
                        {cap.num}
                      </span>
                      <div className="sm:col-span-11">
                        <h3 className="text-sm font-bold text-[#0B1F3A]">{cap.title}</h3>
                        <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                          {cap.description}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
                  <div className="text-xs text-slate-600">
                    <span className="block text-[11px] text-slate-500">Pimpinan Sekolah</span>
                    <strong className="font-semibold text-[#0B1F3A]">{principalName}</strong>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span>Kepala Sekolah</span>
                  </div>

                  <button
                    type="button"
                    onClick={onOpenLogin}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg transition-colors cursor-pointer shrink-0"
                  >
                    <LogIn className="w-3.5 h-3.5 text-[#E6C36A]" />
                    Masuk ke Portal SIAKAD
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Direktori Tenaga Pendidik */}
        <section
          id="tenaga-pendidik"
          className="bg-white border-t border-slate-200 py-14 scroll-mt-20"
        >
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#966B0B]">
                  Direktori Resmi Sekolah
                </p>
                <h2 className="text-2xl sm:text-3xl font-serif font-bold text-[#0B1F3A] mt-1">
                  Tenaga Pendidik & Pimpinan ({portal?.teachers.length || 0})
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  Tersusun berdasarkan urutan abjad (A–Z). Klik tombol jadwal pada nama pendidik untuk melihat sesi mengajarnya.
                </p>
              </div>

              <div className="relative w-full md:w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  aria-label="Cari nama guru atau mata pelajaran"
                  value={teacherSearch}
                  onChange={(e) => setTeacherSearch(e.target.value)}
                  placeholder="Cari nama guru atau tugas..."
                  className="w-full pl-8 pr-8 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:border-[#0B1F3A]"
                />
                {teacherSearch && (
                  <button
                    type="button"
                    onClick={() => setTeacherSearch('')}
                    aria-label="Hapus pencarian guru"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {filteredTeachers.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 border border-slate-200 rounded-xl">
                Tidak ada tenaga pendidik yang cocok dengan kata kunci "{teacherSearch}".
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-x-6 border-t border-slate-200">
                {filteredTeachers.map((teacher, idx) => {
                  const slotCount = teacherScheduleCounts.get(teacher.id) || 0;
                  return (
                    <div
                      key={teacher.id}
                      className="py-3.5 border-b border-slate-200 flex items-start justify-between gap-3"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span className="font-mono text-[11px] tabular-nums text-slate-400 pt-0.5 shrink-0">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <div className="min-w-0">
                          <h3 className="text-xs font-bold text-[#0B1F3A] leading-snug">
                            {teacher.fullName}
                          </h3>
                          <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">
                            {teacher.position || 'Guru Mata Pelajaran'}
                          </p>
                        </div>
                      </div>

                      {slotCount > 0 && (
                        <button
                          type="button"
                          onClick={() => handleViewTeacherSchedule(teacher.fullName)}
                          title={`Lihat ${slotCount} jadwal ${teacher.fullName}`}
                          className="text-[11px] font-mono tabular-nums font-semibold text-[#966B0B] hover:text-[#0B1F3A] whitespace-nowrap shrink-0 pt-0.5 cursor-pointer"
                        >
                          {slotCount} sesi →
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </main>

      {/* Comprehensive Institutional Footer */}
      <footer className="bg-[#071426] text-slate-300 border-t border-white/10">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8 pb-8 border-b border-white/10">
            <div className="md:col-span-5 space-y-3">
              <div className="flex items-center gap-3">
                <SchoolLogo src={schoolLogo} size="md" className="border-[#C69214]/60 shrink-0" />
                <div>
                  <p className="font-serif text-base font-bold text-white">{schoolName}</p>
                  <p className="text-xs text-[#E6C36A]">Sistem Informasi Akademik Terpadu</p>
                </div>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed max-w-md flex items-start gap-2">
                <MapPin className="w-3.5 h-3.5 text-[#E6C36A] shrink-0 mt-0.5" />
                <span>{schoolAddress}</span>
              </p>
              <p className="text-xs text-slate-400">
                Kepala Sekolah: <span className="text-slate-200 font-medium">{principalName}</span>
              </p>
            </div>

            <div className="md:col-span-3 space-y-2.5 text-xs">
              <p className="font-semibold text-white uppercase tracking-wider text-[11px]">
                Navigasi Cepat
              </p>
              <ul className="space-y-2 text-slate-400">
                <li>
                  <a href="#jadwal-pelajaran" className="hover:text-[#E6C36A] transition-colors">
                    Jadwal Pelajaran Mingguan
                  </a>
                </li>
                <li>
                  <a href="#input-jurnal" className="hover:text-[#E6C36A] transition-colors">
                    Input Jurnal Mengajar
                  </a>
                </li>
                <li>
                  <a href="#riwayat-jurnal" className="hover:text-[#E6C36A] transition-colors">
                    Riwayat & Rekap PDF Jurnal
                  </a>
                </li>
                <li>
                  <a href="#profil-kelas" className="hover:text-[#E6C36A] transition-colors">
                    Profil Kelas & Wali Kelas
                  </a>
                </li>
                <li>
                  <a href="#tenaga-pendidik" className="hover:text-[#E6C36A] transition-colors">
                    Direktori Tenaga Pendidik
                  </a>
                </li>
              </ul>
            </div>

            <div className="md:col-span-4 space-y-3 text-xs">
              <p className="font-semibold text-white uppercase tracking-wider text-[11px]">
                Periode Akademik Aktif
              </p>
              <div className="space-y-1.5 text-slate-400">
                <p>
                  Tahun Pelajaran:{' '}
                  <strong className="font-mono text-white">{activeYearName}</strong>
                </p>
                <p>
                  Semester Aktif:{' '}
                  <strong className="text-white">{activeSemesterName}</strong>
                </p>
                <p className="flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-[#E6C36A]" />
                  <span>
                    {portal?.classes.length || 6} Kelas · {totalStudents} Murid ·{' '}
                    {portal?.teachers.length || 20} Pendidik
                  </span>
                </p>
              </div>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onOpenLogin}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#071426] bg-[#E6C36A] hover:bg-[#D9A932] rounded-lg transition-colors cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  Masuk SIAKAD Guru & Admin
                </button>
              </div>
            </div>
          </div>

          <div className="pt-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-400">
            <span>
              {schoolName} · {schoolLocation}
            </span>
            <span>Sistem Informasi Akademik, Jadwal Pelajaran & Jurnal Mengajar</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
