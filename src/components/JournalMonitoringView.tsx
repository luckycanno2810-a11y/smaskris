import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpenCheck,
  CalendarCheck2,
  ClipboardList,
  FileSpreadsheet,
  Printer,
  RefreshCw,
  Search,
  Users,
  X,
  ArrowRight,
  Trash2,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import {
  AcademicYear,
  AuthUser,
  ClassRoom,
  JournalMonitoringResponse,
  SchoolSettings,
  Semester,
  UserRole,
} from '../types/academic';
import { apiFetch } from '../lib/api';
import { subscribeRealtime } from '../lib/realtime';
import {
  downloadJournalMonitoringPdf,
  downloadJournalsPdf,
  exportJournalMonitoringXlsx,
} from '../lib/exporters';
import { useToast } from './ToastContext';

interface JournalMonitoringViewProps {
  user: AuthUser;
  activePersona: UserRole;
  school: SchoolSettings;
  academicYears: AcademicYear[];
  semesters: Semester[];
  classes: ClassRoom[];
  fixedClassId?: string | null;
  onNavigateToJournal?: () => void;
}

function getTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function formatDateTimeShort(iso: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function shortTeacherLabel(name: string): string {
  const clean = name.split(',')[0].trim();
  return clean.length > 18 ? `${clean.slice(0, 17)}…` : clean;
}

export function JournalMonitoringView({
  user,
  activePersona,
  school,
  academicYears,
  semesters,
  classes,
  fixedClassId,
  onNavigateToJournal,
}: JournalMonitoringViewProps) {
  const { notify } = useToast();

  const [yearId, setYearId] = useState(school.activeAcademicYearId);
  const [semesterId, setSemesterId] = useState(school.activeSemesterId);
  const [classId, setClassId] = useState(fixedClassId || '');
  const [monitorDate, setMonitorDate] = useState(getTodayIso());
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [data, setData] = useState<JournalMonitoringResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'teachers' | 'daily' | 'journals'>('teachers');

  // Tab-local filters
  const [teacherSearch, setTeacherSearch] = useState('');
  const [teacherStatusFilter, setTeacherStatusFilter] = useState<'all' | 'SUDAH_INPUT' | 'BELUM_INPUT'>('all');
  const [dailyStatusFilter, setDailyStatusFilter] = useState<'all' | 'filled' | 'unfilled'>('all');
  const [journalTeacherFilter, setJournalTeacherFilter] = useState('');
  const [journalSearch, setJournalSearch] = useState('');

  const loadMonitoring = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        academicYearId: yearId,
        semesterId,
        monitorDate,
        persona: activePersona,
      });
      if (classId) qs.set('classId', classId);
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);

      const res = await apiFetch<JournalMonitoringResponse>(
        `/api/journals/monitoring?${qs.toString()}`
      );
      setData(res);
    } catch (err: any) {
      notify('error', 'Gagal memuat monitoring jurnal', err.message);
    } finally {
      setLoading(false);
    }
  }, [yearId, semesterId, classId, monitorDate, dateFrom, dateTo, activePersona, notify]);

  useEffect(() => {
    loadMonitoring();
  }, [loadMonitoring]);

  useEffect(() => {
    return subscribeRealtime((msg) => {
      if (msg.type === 'journals:updated' || msg.type === 'schedules:updated') {
        loadMonitoring();
      }
    });
  }, [loadMonitoring]);

  const activeYearName = useMemo(
    () => academicYears.find((y) => y.id === yearId)?.name || '—',
    [academicYears, yearId]
  );
  const activeSemesterName = useMemo(
    () => semesters.find((s) => s.id === semesterId)?.name || '—',
    [semesters, semesterId]
  );
  const activeClassLabel = useMemo(() => {
    if (!classId) return 'Semua Kelas';
    const found = classes.find((c) => c.id === classId);
    return found ? `Kelas ${found.name}` : 'Semua Kelas';
  }, [classes, classId]);

  const periodLabel = useMemo(() => {
    if (dateFrom && dateTo) return `${dateFrom} s.d. ${dateTo}`;
    if (dateFrom) return `Mulai ${dateFrom}`;
    if (dateTo) return `Sampai ${dateTo}`;
    return `Semester ${activeSemesterName}`;
  }, [dateFrom, dateTo, activeSemesterName]);

  const filteredTeachers = useMemo(() => {
    if (!data) return [];
    const q = teacherSearch.trim().toLowerCase();
    return data.teacherRecap.filter((t) => {
      if (teacherStatusFilter !== 'all' && t.status !== teacherStatusFilter) return false;
      if (q) {
        const hay = `${t.teacherName} ${t.assignedSubjects.join(' ')} ${t.assignedClasses.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, teacherSearch, teacherStatusFilter]);

  const filteredDailySlots = useMemo(() => {
    if (!data) return [];
    return data.dailyScheduleCheck.filter((slot) => {
      if (dailyStatusFilter === 'filled' && !slot.isFilled) return false;
      if (dailyStatusFilter === 'unfilled' && slot.isFilled) return false;
      return true;
    });
  }, [data, dailyStatusFilter]);

  const filteredJournals = useMemo(() => {
    if (!data) return [];
    const q = journalSearch.trim().toLowerCase();
    return data.journals.filter((j) => {
      if (journalTeacherFilter && j.teacherId !== journalTeacherFilter) return false;
      if (q) {
        const hay = `${j.teacherName} ${j.subjectName} ${j.className} ${j.topic} ${j.activities || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, journalTeacherFilter, journalSearch]);

  const chartData = useMemo(() => {
    if (!data) return [];
    return data.teacherRecap.map((t) => ({
      name: shortTeacherLabel(t.teacherName),
      fullName: t.teacherName,
      jurnal: t.journalCount,
      jadwalMingguan: t.weeklyScheduleCount,
    }));
  }, [data]);

  const handleDrillTeacher = (teacherId: string) => {
    setJournalTeacherFilter(teacherId);
    setActiveTab('journals');
  };

  const handleDeleteJournal = async (id: string) => {
    try {
      await apiFetch(`/api/journals/${encodeURIComponent(id)}`, { method: 'DELETE' });
      notify('success', 'Jurnal mengajar dihapus');
      await loadMonitoring();
    } catch (err: any) {
      notify('error', 'Gagal menghapus jurnal', err.message);
    }
  };

  const handleExportPdf = async () => {
    if (!data) return;
    if (activeTab === 'journals') {
      const tObj = data.teacherRecap.find((t) => t.teacherId === journalTeacherFilter);
      await downloadJournalsPdf(school, filteredJournals, {
        yearName: activeYearName,
        semesterName: activeSemesterName,
        dateLabel: periodLabel,
        classLabel: activeClassLabel,
        teacherLabel: tObj ? tObj.teacherName : 'Semua Guru',
      });
      notify('success', 'Rekap Rincian Jurnal PDF berhasil diunduh');
      return;
    }
    await downloadJournalMonitoringPdf(school, filteredTeachers, {
      yearName: activeYearName,
      semesterName: activeSemesterName,
      monitorDate: `${data.monitorDate} (${data.monitorDayName})`,
      classLabel: activeClassLabel,
      periodLabel,
    });
    notify('success', 'Laporan Monitoring Jurnal Guru PDF berhasil diunduh');
  };

  const handleExportXlsx = async () => {
    if (!data) return;
    await exportJournalMonitoringXlsx(school, filteredTeachers, filteredJournals, {
      yearName: activeYearName,
      semesterName: activeSemesterName,
      monitorDate: `${data.monitorDate} (${data.monitorDayName})`,
      classLabel: activeClassLabel,
      periodLabel,
    });
    notify('success', 'Laporan Monitoring Jurnal Guru Excel berhasil diunduh');
  };

  const headingTitle =
    activePersona === 'wali_kelas'
      ? `Monitoring Jurnal Mengajar — ${activeClassLabel}`
      : activePersona === 'guru'
        ? 'Monitoring Jurnal Mengajar Saya'
        : 'Monitoring Jurnal Guru Mata Pelajaran';

  const headingSubtitle =
    activePersona === 'wali_kelas'
      ? 'Pantau kepatuhan input jurnal pembelajaran guru mata pelajaran di kelas binaan Anda secara real-time.'
      : activePersona === 'guru'
        ? 'Pantau riwayat input jurnal mengajar dan kesesuaian dengan jadwal pelajaran yang Anda ampu.'
        : 'Pantau kepatuhan input jurnal mengajar harian, progres per guru mata pelajaran, serta rincian materi dan kehadiran murid.';

  return (
    <div className="space-y-5">
      {/* Page Header & Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A] text-balance">{headingTitle}</h1>
          <p className="text-xs text-slate-500 mt-0.5">{headingSubtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadMonitoring}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
          <button
            type="button"
            disabled={!data || data.teacherRecap.length === 0}
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#0B1F3A] bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Cetak PDF
          </button>
          <button
            type="button"
            disabled={!data || data.teacherRecap.length === 0}
            onClick={handleExportXlsx}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#E6C36A]" />
            Ekspor Excel
          </button>
        </div>
      </div>

      {/* Global Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-end gap-3 text-xs">
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">
            Tahun Pelajaran
          </label>
          <select
            value={yearId}
            onChange={(e) => setYearId(e.target.value)}
            className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-800"
          >
            {academicYears.map((y) => (
              <option key={y.id} value={y.id}>
                {y.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Semester</label>
          <select
            value={semesterId}
            onChange={(e) => setSemesterId(e.target.value)}
            className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-800"
          >
            {semesters
              .filter((s) => s.academicYearId === yearId)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  Semester {s.name}
                </option>
              ))}
          </select>
        </div>

        {!fixedClassId && (
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Kelas</label>
            <select
              value={classId}
              onChange={(e) => setClassId(e.target.value)}
              className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-800"
            >
              <option value="">Semua Kelas</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  Kelas {c.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">
            Tanggal Cek Harian
          </label>
          <input
            type="date"
            value={monitorDate}
            onChange={(e) => setMonitorDate(e.target.value)}
            className="px-2.5 py-1.5 font-mono border border-slate-300 rounded-lg bg-white text-slate-800"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">
            Rentang Periode Jurnal
          </label>
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              aria-label="Dari tanggal monitoring"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="px-2.5 py-1.5 font-mono border border-slate-300 rounded-lg bg-white text-slate-800"
            />
            <span className="text-slate-400">s.d.</span>
            <input
              type="date"
              aria-label="Sampai tanggal monitoring"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="px-2.5 py-1.5 font-mono border border-slate-300 rounded-lg bg-white text-slate-800"
            />
          </div>
        </div>

        {(dateFrom || dateTo || (!fixedClassId && classId)) && (
          <button
            type="button"
            onClick={() => {
              setDateFrom('');
              setDateTo('');
              if (!fixedClassId) setClassId('');
            }}
            className="px-3 py-1.5 text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
          >
            Reset Filter
          </button>
        )}
      </div>

      {/* 4-Column KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Guru Sudah Input Jurnal</p>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-mono font-bold tabular-nums text-[#0B1F3A]">
              {data?.summary.teachersSubmittedCount ?? 0}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              / {data?.summary.totalTeachersAssigned ?? 0} guru
            </span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            {data?.summary.teachersNotSubmittedCount ?? 0} guru belum input pada periode ini
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">
            Kepatuhan Jadwal ({data?.monitorDayName || 'Harian'})
          </p>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-mono font-bold tabular-nums text-[#0B1F3A]">
              {data?.summary.todayFilledSlots ?? 0}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              / {data?.summary.todayScheduledSlots ?? 0} jam terjadwal
            </span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            {data?.summary.todayCompliancePct !== null && data?.summary.todayCompliancePct !== undefined
              ? `${data.summary.todayCompliancePct.toFixed(1)}% terpenuhi pada ${data.monitorDate}`
              : `Tidak ada jadwal kelas pada ${data?.monitorDate || monitorDate}`}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Jurnal Masuk</p>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-mono font-bold tabular-nums text-[#0B1F3A]">
              {data?.summary.totalJournals ?? 0}
            </span>
            <span className="text-xs text-slate-500">entri</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            Periode {periodLabel} · {activeClassLabel}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Rata-rata Kehadiran Murid</p>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-mono font-bold tabular-nums text-emerald-700">
              {data?.summary.avgAttendanceRate !== null && data?.summary.avgAttendanceRate !== undefined
                ? `${data.summary.avgAttendanceRate.toFixed(1)}%`
                : '—'}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            Berdasarkan catatan absensi di jurnal guru
          </p>
        </div>
      </div>

      {/* Segmented Navigation Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setActiveTab('teachers')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'teachers'
                ? 'bg-[#0B1F3A] text-[#F3D58D]'
                : 'text-slate-600 hover:text-[#0B1F3A]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Rekap Per Guru ({data?.teacherRecap.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('daily')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'daily'
                ? 'bg-[#0B1F3A] text-[#F3D58D]'
                : 'text-slate-600 hover:text-[#0B1F3A]'
            }`}
          >
            <CalendarCheck2 className="w-3.5 h-3.5" />
            Cek Jadwal Harian ({data?.summary.todayFilledSlots ?? 0}/{data?.summary.todayScheduledSlots ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('journals')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'journals'
                ? 'bg-[#0B1F3A] text-[#F3D58D]'
                : 'text-slate-600 hover:text-[#0B1F3A]'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            Rincian Jurnal Masuk ({data?.journals.length ?? 0})
          </button>
        </div>

        {onNavigateToJournal && (
          <button
            type="button"
            onClick={onNavigateToJournal}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B1F3A] hover:text-[#C69214] whitespace-nowrap self-start sm:self-auto cursor-pointer"
          >
            <BookOpenCheck className="w-3.5 h-3.5" />
            Buka Form Input Jurnal
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* TAB 1: REKAP PER GURU MAPEL */}
      {activeTab === 'teachers' && (
        <div className="space-y-5">
          {/* Chart comparing Journal Inputs vs Weekly Schedule Load */}
          {chartData.length > 1 && (
            <section className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-sm font-bold text-[#0B1F3A]">
                    Grafik Aktivitas Input Jurnal Guru Mata Pelajaran
                  </h2>
                  <p className="text-xs text-slate-500">
                    Perbandingan jumlah jurnal yang telah diinput dibandingkan beban jadwal mengajar mingguan.
                  </p>
                </div>
                <div className="flex items-center gap-4 text-[11px] text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#0B1F3A] inline-block" />
                    Jurnal Diinput
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#C69214] inline-block" />
                    Jadwal / Minggu
                  </span>
                </div>
              </div>
              <div className="h-[250px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 42 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 10, fill: '#475569' }}
                      interval={0}
                      angle={-32}
                      textAnchor="end"
                      height={58}
                    />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#FFFFFF',
                        borderColor: '#CBD5E1',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                      labelFormatter={(_label, payload) =>
                        payload?.[0]?.payload?.fullName || String(_label)
                      }
                    />
                    <Bar dataKey="jurnal" name="Jurnal Diinput" fill="#0B1F3A" radius={[4, 4, 0, 0]} />
                    <Bar
                      dataKey="jadwalMingguan"
                      name="Jadwal / Minggu"
                      fill="#C69214"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          {/* Teacher Recap Table */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={teacherSearch}
                  onChange={(e) => setTeacherSearch(e.target.value)}
                  placeholder="Cari nama guru atau mata pelajaran..."
                  className="w-full pl-8 pr-7 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:border-[#0B1F3A]"
                />
                {teacherSearch && (
                  <button
                    type="button"
                    onClick={() => setTeacherSearch('')}
                    aria-label="Hapus pencarian guru"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg text-xs">
                {(
                  [
                    { key: 'all', label: 'Semua' },
                    { key: 'SUDAH_INPUT', label: 'Sudah Input' },
                    { key: 'BELUM_INPUT', label: 'Belum Input' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setTeacherStatusFilter(opt.key)}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      teacherStatusFilter === opt.key
                        ? 'bg-white text-[#0B1F3A] font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <div className="p-10 text-center text-xs text-slate-500">
                Memuat data monitoring guru mata pelajaran...
              </div>
            ) : filteredTeachers.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">
                Tidak ada data guru yang sesuai dengan filter saat ini.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                      <th className="py-2.5 px-3 text-center w-10">No</th>
                      <th className="py-2.5 px-4">Nama Guru Mapel</th>
                      <th className="py-2.5 px-4">Mata Pelajaran & Kelas Diampu</th>
                      <th className="py-2.5 px-3 text-center whitespace-nowrap">Jadwal/Mg</th>
                      <th className="py-2.5 px-3 text-center whitespace-nowrap">Jurnal Diinput</th>
                      <th className="py-2.5 px-3 text-center whitespace-nowrap">
                        Cek {data?.monitorDayName}
                      </th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Terakhir Input</th>
                      <th className="py-2.5 px-3 text-center whitespace-nowrap">% Hadir</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTeachers.map((t, idx) => (
                      <tr
                        key={t.teacherId}
                        className="border-b border-slate-100 hover:bg-slate-50/80 align-top"
                      >
                        <td className="py-3 px-3 text-center font-mono tabular-nums text-slate-400">
                          {idx + 1}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#0B1F3A]">{t.teacherName}</div>
                          <div className="text-[11px] text-slate-500">{t.position}</div>
                        </td>
                        <td className="py-3 px-4 max-w-xs">
                          <div className="text-slate-800 leading-snug">
                            {t.assignedSubjects.length > 0 ? t.assignedSubjects.join(', ') : '—'}
                          </div>
                          {t.assignedClasses.length > 0 && (
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              Kelas: {t.assignedClasses.join(', ')}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center font-mono tabular-nums text-slate-700">
                          {t.weeklyScheduleCount}
                        </td>
                        <td className="py-3 px-3 text-center font-mono tabular-nums font-bold text-[#0B1F3A]">
                          {t.journalCount}
                        </td>
                        <td className="py-3 px-3 text-center font-mono tabular-nums whitespace-nowrap">
                          {t.todayScheduled > 0 ? (
                            <span
                              className={
                                t.todaySubmitted >= t.todayScheduled
                                  ? 'font-semibold text-emerald-700'
                                  : t.todaySubmitted > 0
                                    ? 'font-semibold text-amber-700'
                                    : 'text-red-700'
                              }
                            >
                              {t.todaySubmitted}/{t.todayScheduled}
                            </span>
                          ) : (
                            <span className="text-slate-400">
                              {t.todaySubmitted > 0 ? `${t.todaySubmitted}/0` : '—'}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {t.lastSubmittedDate ? (
                            <div>
                              <div className="font-mono tabular-nums text-slate-800">
                                {t.lastSubmittedDate}
                              </div>
                              <div className="text-[11px] text-slate-400">
                                {formatDateTimeShort(t.lastSubmittedAt)}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400">Belum ada</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center font-mono tabular-nums whitespace-nowrap">
                          {t.attendanceRate !== null ? (
                            <span className="font-semibold text-emerald-700">
                              {t.attendanceRate.toFixed(1)}%
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap font-semibold">
                          {t.status === 'SUDAH_INPUT' ? (
                            <span className="text-emerald-700">Sudah Input</span>
                          ) : (
                            <span className="text-amber-700">Belum Input</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleDrillTeacher(t.teacherId)}
                            className="text-xs font-semibold text-[#0B1F3A] hover:text-[#C69214] cursor-pointer"
                          >
                            Lihat Jurnal
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: CEK KEPATUHAN JADWAL HARIAN */}
      {activeTab === 'daily' && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#0B1F3A]">
                Daftar Jadwal & Status Input Jurnal — {data?.monitorDayName}, {data?.monitorDate}
              </h2>
              <p className="text-xs text-slate-500">
                Memeriksa apakah setiap jam pelajaran yang terjadwal sudah dilengkapi jurnal mengajar oleh guru pengampu.
              </p>
            </div>

            <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg text-xs shrink-0">
              {(
                [
                  { key: 'all', label: 'Semua Slot' },
                  { key: 'filled', label: 'Sudah Diisi' },
                  { key: 'unfilled', label: 'Belum Diisi' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setDailyStatusFilter(opt.key)}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    dailyStatusFilter === opt.key
                      ? 'bg-white text-[#0B1F3A] font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Memeriksa kepatuhan jadwal harian...
            </div>
          ) : filteredDailySlots.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Tidak ada slot jadwal kelas yang cocok pada {data?.monitorDayName}, {data?.monitorDate}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                    <th className="py-2.5 px-4 whitespace-nowrap">Jam & Waktu</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">Kelas</th>
                    <th className="py-2.5 px-4">Mata Pelajaran</th>
                    <th className="py-2.5 px-4">Guru Pengampu</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Status Input</th>
                    <th className="py-2.5 px-4">Materi & Absensi Diinput</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDailySlots.map((slot) => (
                    <tr
                      key={slot.scheduleId}
                      className="border-b border-slate-100 hover:bg-slate-50/80 align-top"
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono font-semibold text-[#0B1F3A] tabular-nums">
                          Jam {slot.periodNumber}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500">
                          {slot.startTime}–{slot.endTime}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-center font-bold text-[#0B1F3A] whitespace-nowrap">
                        {slot.className}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{slot.subjectName}</div>
                        {slot.room && <div className="text-[11px] text-slate-500">{slot.room}</div>}
                      </td>
                      <td className="py-3 px-4 text-slate-800">{slot.teacherName}</td>
                      <td className="py-3 px-3 whitespace-nowrap font-semibold">
                        {slot.isFilled ? (
                          <span className="text-emerald-700">Sudah Diisi</span>
                        ) : (
                          <span className="text-red-700">Belum Diisi</span>
                        )}
                      </td>
                      <td className="py-3 px-4 max-w-md">
                        {slot.journal ? (
                          <div>
                            <div className="font-medium text-slate-900">{slot.journal.topic}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                              H:{slot.journal.presentCount} · S:{slot.journal.sickCount} · I:
                              {slot.journal.permitCount} · A:{slot.journal.absentCount}
                              {' · '}
                              Diinput {formatDateTimeShort(slot.journal.createdAt)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">
                            Belum ada jurnal yang dicatat untuk slot ini.
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: RINCIAN JURNAL MASUK */}
      {activeTab === 'journals' && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={journalSearch}
                  onChange={(e) => setJournalSearch(e.target.value)}
                  placeholder="Cari materi, mapel, atau guru..."
                  className="w-full pl-8 pr-7 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:border-[#0B1F3A]"
                />
                {journalSearch && (
                  <button
                    type="button"
                    onClick={() => setJournalSearch('')}
                    aria-label="Hapus pencarian jurnal"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <select
                aria-label="Filter guru pada rincian jurnal"
                value={journalTeacherFilter}
                onChange={(e) => setJournalTeacherFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white max-w-[240px]"
              >
                <option value="">Semua Guru Mapel</option>
                {data?.teacherRecap.map((t) => (
                  <option key={t.teacherId} value={t.teacherId}>
                    {t.teacherName} ({t.journalCount})
                  </option>
                ))}
              </select>

              {(journalTeacherFilter || journalSearch) && (
                <button
                  type="button"
                  onClick={() => {
                    setJournalTeacherFilter('');
                    setJournalSearch('');
                  }}
                  className="px-2.5 py-1.5 text-xs text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>

            <span className="text-xs font-mono tabular-nums text-slate-500">
              {filteredJournals.length} jurnal
            </span>
          </div>

          {loading ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Memuat rincian jurnal mengajar...
            </div>
          ) : filteredJournals.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500 space-y-2">
              <p>Belum ada jurnal mengajar yang tercatat sesuai filter saat ini.</p>
              {onNavigateToJournal && (
                <button
                  type="button"
                  onClick={onNavigateToJournal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg cursor-pointer"
                >
                  <BookOpenCheck className="w-3.5 h-3.5 text-[#E6C36A]" />
                  Input Jurnal Mengajar
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                    <th className="py-2.5 px-4 whitespace-nowrap">Tanggal & Jam</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">Kelas</th>
                    <th className="py-2.5 px-4">Mata Pelajaran & Guru</th>
                    <th className="py-2.5 px-4">Materi & Kegiatan</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">H/S/I/A</th>
                    <th className="py-2.5 px-4">Murid Tidak Hadir & Catatan</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Waktu Input</th>
                    {user.role === 'admin' && (
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Aksi</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {filteredJournals.map((j) => {
                    const absentList = (j.studentAttendances || []).filter((a) => a.status !== 'H');
                    return (
                      <tr
                        key={j.id}
                        className="border-b border-slate-100 hover:bg-slate-50/80 align-top"
                      >
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-mono font-semibold text-[#0B1F3A] tabular-nums">
                            {j.journalDate}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {j.dayName} · {j.periodLabel}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-center font-bold text-[#0B1F3A] whitespace-nowrap">
                          {j.className}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{j.subjectName}</div>
                          <div className="text-[11px] text-slate-600">{j.teacherName}</div>
                        </td>
                        <td className="py-3 px-4 max-w-sm">
                          <div className="font-medium text-slate-900">{j.topic}</div>
                          {j.activities && (
                            <p className="text-[11px] text-slate-600 mt-0.5">{j.activities}</p>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center font-mono tabular-nums whitespace-nowrap">
                          <span className="text-emerald-700 font-semibold">{j.presentCount}</span>
                          <span className="text-slate-300 mx-0.5">/</span>
                          <span className="text-amber-700">{j.sickCount}</span>
                          <span className="text-slate-300 mx-0.5">/</span>
                          <span className="text-blue-700">{j.permitCount}</span>
                          <span className="text-slate-300 mx-0.5">/</span>
                          <span className="text-red-700">{j.absentCount}</span>
                        </td>
                        <td className="py-3 px-4 max-w-[240px] space-y-1 text-[11px] text-slate-600">
                          {absentList.length > 0 && (
                            <p className="text-slate-700 leading-snug">
                              {absentList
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
                          <div>{j.notes || (absentList.length > 0 ? '' : '—')}</div>
                        </td>
                        <td className="py-3 px-3 text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {formatDateTimeShort(j.createdAt)}
                        </td>
                        {user.role === 'admin' && (
                          <td className="py-3 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteJournal(j.id)}
                              title="Hapus jurnal"
                              className="p-1.5 text-slate-400 hover:text-red-600 rounded-md cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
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
      )}
    </div>
  );
}
