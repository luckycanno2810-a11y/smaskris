import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Users,
  GraduationCap,
  School,
  BookOpen,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Award,
  FileSpreadsheet,
  BarChart3,
  FileDown,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
  Cell,
} from 'recharts';
import {
  AcademicYear,
  AuthUser,
  ClassRoom,
  HomeroomSubjectAverage,
  SchoolSettings,
  Semester,
  Subject,
} from '../types/academic';
import { apiFetch } from '../lib/api';
import { formatScoreId } from '../lib/grading';
import { downloadCombinedClassRaporPdf } from '../lib/exporters';
import { subscribeRealtime } from '../lib/realtime';
import { useToast } from './ToastContext';
import { SchoolLogo } from './SchoolLogo';

interface DashboardsViewProps {
  user: AuthUser;
  activePersona: 'admin' | 'kepala_sekolah' | 'guru' | 'wali_kelas';
  school: SchoolSettings;
  activeYear?: AcademicYear;
  activeSemester?: Semester;
  classes: ClassRoom[];
  subjects: Subject[];
  onNavigate: (menuKey: string) => void;
}

export function DashboardsView({
  user,
  activePersona,
  school,
  activeYear,
  activeSemester,
  classes,
  subjects,
  onNavigate,
}: DashboardsViewProps) {
  const { notify } = useToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [chartSort, setChartSort] = useState<'default' | 'desc' | 'asc'>('default');
  const [selectedSubject, setSelectedSubject] = useState<HomeroomSubjectAverage | null>(null);
  const [exportingClassPdf, setExportingClassPdf] = useState(false);

  const loadDashboard = useCallback(() => {
    setLoading(true);
    apiFetch('/api/dashboard')
      .then((res) => setData(res))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadDashboard();
    return subscribeRealtime((msg) => {
      if (
        msg.type === 'grades:updated' ||
        msg.type === 'students:updated' ||
        msg.type === 'bootstrap:updated'
      ) {
        loadDashboard();
      }
    });
  }, [activeYear?.id, activeSemester?.id, loadDashboard]);

  const homeroomChartData = useMemo(() => {
    const raw: HomeroomSubjectAverage[] = data?.homeroomSummary?.subjectAverages || [];
    const mapped = raw.map((item) => ({
      ...item,
      chartScore: item.averageScore ?? 0,
    }));
    if (chartSort === 'desc') {
      return [...mapped].sort((a, b) => (b.averageScore ?? -1) - (a.averageScore ?? -1));
    }
    if (chartSort === 'asc') {
      return [...mapped].sort((a, b) => (a.averageScore ?? 999) - (b.averageScore ?? 999));
    }
    return mapped;
  }, [data, chartSort]);

  const highestAvgSubjectId = useMemo(() => {
    let bestId: string | null = null;
    let bestVal = -1;
    for (const s of homeroomChartData) {
      if (s.averageScore !== null && s.averageScore > bestVal) {
        bestVal = s.averageScore;
        bestId = s.subjectId;
      }
    }
    return bestId;
  }, [homeroomChartData]);

  const handleDownloadAllHomeroomRapor = async () => {
    const classId = data?.homeroomSummary?.classId;
    if (!classId) return;
    setExportingClassPdf(true);
    try {
      const q = new URLSearchParams();
      if (activeSemester?.id) q.set('semesterId', activeSemester.id);
      if (activeYear?.id) q.set('academicYearId', activeYear.id);
      const res = await apiFetch<{
        classRoom: { name: string };
        semester: { name: string };
        academicYear: { name: string };
        rapors: any[];
      }>(`/api/rapor/class/${encodeURIComponent(classId)}?${q.toString()}`);

      if (!res.rapors || res.rapors.length === 0) {
        notify('warning', 'Belum ada murid di kelas ini', 'Tambahkan data murid terlebih dahulu sebelum mencetak rapor gabungan.');
        return;
      }
      await downloadCombinedClassRaporPdf(
        res.rapors,
        res.classRoom.name,
        res.semester.name,
        res.academicYear.name
      );
      notify(
        'success',
        `Rapor gabungan kelas ${res.classRoom.name} (${res.rapors.length} murid) berhasil diunduh`
      );
    } catch (err: any) {
      notify('error', 'Gagal mengunduh rapor gabungan kelas', err.message);
    } finally {
      setExportingClassPdf(false);
    }
  };

  const unconfiguredSubjects = subjects.filter((s) => !s.isConfigured || s.classIds.length === 0);
  const classesWithoutHomeroom = classes.filter((c) => !c.homeroomTeacherId);

  return (
    <div className="space-y-6">
      {/* Institutional Welcome Banner */}
      <div className="bg-[#0B1F3A] text-white rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <SchoolLogo src={school.logoUrl} size="lg" className="border-[#C69214]/60" />
          <div>
            <p className="text-xs text-[#E6C36A] font-medium">
              {school.schoolName} · {school.location}
            </p>
            <h1 className="text-xl md:text-2xl font-serif font-bold mt-0.5">
              Selamat Datang, {user.fullName}
            </h1>
            <p className="text-xs text-slate-300 mt-1">
              Tahun Pelajaran <span className="font-mono font-semibold text-white">{activeYear?.name || '—'}</span> · Semester{' '}
              <span className="font-semibold text-white">{activeSemester?.name || '—'}</span> · Status Penilaian:{' '}
              <span className={activeSemester?.isGradingOpen ? 'text-emerald-300 font-semibold' : 'text-amber-300 font-semibold'}>
                {activeSemester?.isGradingOpen ? 'Terbuka' : 'Ditutup'}
              </span>
            </p>
          </div>
        </div>

        {(activePersona === 'admin' || activePersona === 'kepala_sekolah' || activePersona === 'guru') && (
          <div className="flex flex-wrap items-center gap-2 self-start md:self-center">
            {(activePersona === 'admin' || activePersona === 'kepala_sekolah') && (
              <button
                type="button"
                onClick={() => onNavigate('journal_monitoring')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/20 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                Monitoring Jurnal Guru
              </button>
            )}
            {activePersona === 'admin' && (
              <button
                type="button"
                onClick={() => onNavigate('kktp')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/20 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                Atur Bobot Penilaian
              </button>
            )}
            {(activePersona === 'admin' || activePersona === 'guru') && (
              <button
                type="button"
                onClick={() => onNavigate('grading')}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-[#C69214] hover:bg-[#B4820E] text-[#071426] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                Input & Pengelolaan Nilai
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>

      {loading || !data ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="bg-white border border-slate-200 rounded-xl p-5 h-24 animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          {/* ==================== ADMIN & KEPALA SEKOLAH DASHBOARD ==================== */}
          {(activePersona === 'admin' || activePersona === 'kepala_sekolah') && (
            <div className="space-y-6">
              {/* Primary 4 KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard
                  label="Guru Aktif"
                  value={String(data.overview.teacherCount)}
                  sub="Pendidik & tenaga kependidikan"
                  icon={<Users className="w-5 h-5 text-[#0B1F3A]" />}
                />
                <StatCard
                  label="Murid Aktif"
                  value={String(data.overview.studentCount)}
                  sub={
                    data.overview.studentCount === 0
                      ? 'Belum ada murid — impor atau tambah'
                      : `Tersebar di ${data.overview.classCount} kelas`
                  }
                  icon={<GraduationCap className="w-5 h-5 text-[#0B1F3A]" />}
                />
                <StatCard
                  label="Kelas & Mata Pelajaran"
                  value={`${data.overview.classCount} / ${data.overview.subjectCount}`}
                  sub="6 kelas · 20 mata pelajaran resmi"
                  icon={<School className="w-5 h-5 text-[#0B1F3A]" />}
                />
                <StatCard
                  label="Penyelesaian Input Nilai"
                  value={`${data.overview.completionPct}%`}
                  sub={`${data.overview.totalCompletedSlots} lengkap · ${data.overview.totalIncompleteSlots} belum lengkap`}
                  icon={<CheckCircle2 className="w-5 h-5 text-[#C69214]" />}
                />
              </div>

              {/* Admin Configuration Attention Strip */}
              {activePersona === 'admin' &&
                (data.overview.studentCount === 0 ||
                  unconfiguredSubjects.length > 0 ||
                  classesWithoutHomeroom.length > 0) && (
                  <div className="bg-white border border-amber-200 rounded-xl p-5 space-y-2.5">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#0B1F3A]">
                      <AlertCircle className="w-4 h-4 text-amber-600" />
                      Status Kelengkapan Pengaturan Awal Sekolah
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                      {data.overview.studentCount === 0 && (
                        <div className="p-3 rounded-lg bg-amber-50/70 border border-amber-200/70 flex flex-col justify-between gap-2">
                          <p className="text-slate-700">
                            <strong>Data Murid Belum Diisi:</strong> Tidak ada murid fiktif yang dimasukkan. Tambahkan atau impor daftar murid resmi via Excel.
                          </p>
                          <button
                            type="button"
                            onClick={() => onNavigate('students')}
                            className="text-left font-semibold text-[#0B1F3A] hover:underline cursor-pointer"
                          >
                            Buka Data Murid →
                          </button>
                        </div>
                      )}
                      {unconfiguredSubjects.length > 0 && (
                        <div className="p-3 rounded-lg bg-amber-50/70 border border-amber-200/70 flex flex-col justify-between gap-2">
                          <p className="text-slate-700">
                            <strong>Pembagian Kelas Mapel Belum Lengkap:</strong>{' '}
                            {unconfiguredSubjects.map((s) => s.name).join(', ')}.
                          </p>
                          <button
                            type="button"
                            onClick={() => onNavigate('subjects')}
                            className="text-left font-semibold text-[#0B1F3A] hover:underline cursor-pointer"
                          >
                            Lengkapi di Mata Pelajaran →
                          </button>
                        </div>
                      )}
                      {classesWithoutHomeroom.length > 0 && (
                        <div className="p-3 rounded-lg bg-amber-50/70 border border-amber-200/70 flex flex-col justify-between gap-2">
                          <p className="text-slate-700">
                            <strong>Wali Kelas Belum Diatur:</strong>{' '}
                            {classesWithoutHomeroom.map((c) => c.name).join(', ')}.
                          </p>
                          <button
                            type="button"
                            onClick={() => onNavigate('homerooms')}
                            className="text-left font-semibold text-[#0B1F3A] hover:underline cursor-pointer"
                          >
                            Atur Wali Kelas →
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}

              {/* Class Academic Performance Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-[#0B1F3A]">
                      Rekapitulasi Akademik & Ketuntasan per Kelas
                    </h2>
                    <p className="text-xs text-slate-500">
                      Kepala Sekolah: {school.principalName}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('leger')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B1F3A] hover:underline cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Buka Leger Nilai
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                        <th className="py-2.5 px-4">Kelas</th>
                        <th className="py-2.5 px-4">Wali Kelas</th>
                        <th className="py-2.5 px-4 text-right">Murid</th>
                        <th className="py-2.5 px-4 text-right">Mapel</th>
                        <th className="py-2.5 px-4 text-right">Progres Input</th>
                        <th className="py-2.5 px-4 text-right">Rata-rata Kelas</th>
                        <th className="py-2.5 px-4 text-right">Ketuntasan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.classSummaries.map((c: any) => (
                        <tr key={c.classId} className="border-b border-slate-100 hover:bg-slate-50">
                          <td className="py-3 px-4 font-bold text-[#0B1F3A]">{c.className}</td>
                          <td className="py-3 px-4 text-slate-700">
                            {c.homeroomTeacherName || (
                              <span className="text-amber-700 italic">Belum diatur</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">{c.studentCount}</td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">{c.subjectCount}</td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {c.completionPct}%{' '}
                            <span className="text-slate-400">({c.completeCount}/{c.completeCount + c.incompleteCount})</span>
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-[#0B1F3A]">
                            {formatScoreId(c.averageScore)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            <span className={c.passingPct >= 75 ? 'text-emerald-700 font-semibold' : 'text-slate-700'}>
                              {c.passingPct}%
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Subject Summary (especially valuable for Kepala Sekolah) */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-100">
                  <h2 className="text-sm font-bold text-[#0B1F3A]">
                    Rekap Hasil Belajar per Mata Pelajaran
                  </h2>
                </div>
                <div className="overflow-x-auto max-h-80">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                        <th className="py-2.5 px-4">Mata Pelajaran</th>
                        <th className="py-2.5 px-4 text-right">Nilai Lengkap</th>
                        <th className="py-2.5 px-4 text-right">Persentase</th>
                        <th className="py-2.5 px-4 text-right">Rata-rata</th>
                        <th className="py-2.5 px-4 text-right">Ketuntasan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.subjectSummaries.map((s: any) => (
                        <tr key={s.subjectId} className="border-b border-slate-100">
                          <td className="py-2.5 px-4 font-medium text-slate-900">{s.subjectName}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                            {s.completeSlots} / {s.totalSlots}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">{s.completionPct}%</td>
                          <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-[#0B1F3A]">
                            {formatScoreId(s.averageScore)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">{s.passingPct}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ==================== GURU MATA PELAJARAN DASHBOARD ==================== */}
          {activePersona === 'guru' && (
            <div className="space-y-6">
              {(() => {
                const list: any[] = data.teacherProgress || [];
                const totalStudents = list.reduce((a, b) => a + b.studentCount, 0);
                const totalComplete = list.reduce((a, b) => a + b.completeCount, 0);
                const totalIncomplete = list.reduce((a, b) => a + b.incompleteCount, 0);
                const pct = totalStudents > 0 ? Math.round((totalComplete / totalStudents) * 100) : 0;
                const uniqueSubjects = Array.from(new Set(list.map((i) => i.subjectName)));

                return (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      <StatCard
                        label="Penugasan Mengajar"
                        value={`${list.length} Kelas`}
                        sub={uniqueSubjects.join(', ') || 'Belum ada penugasan'}
                        icon={<BookOpen className="w-5 h-5 text-[#0B1F3A]" />}
                      />
                      <StatCard
                        label="Total Murid Diampu"
                        value={String(totalStudents)}
                        sub="Akumulasi seluruh kelas ajar"
                        icon={<GraduationCap className="w-5 h-5 text-[#0B1F3A]" />}
                      />
                      <StatCard
                        label="Nilai Lengkap / Belum"
                        value={`${totalComplete} / ${totalIncomplete}`}
                        sub="Komponen wajib terpenuhi"
                        icon={<CheckCircle2 className="w-5 h-5 text-emerald-700" />}
                      />
                      <StatCard
                        label="Persentase Input Nilai"
                        value={`${pct}%`}
                        sub={pct === 100 && totalStudents > 0 ? 'Semua nilai lengkap' : 'Sedang berjalan'}
                        icon={<Award className="w-5 h-5 text-[#C69214]" />}
                      />
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                        <h2 className="text-sm font-bold text-[#0B1F3A]">
                          Daftar Kelas & Mata Pelajaran yang Diampu
                        </h2>
                        <button
                          type="button"
                          onClick={() => onNavigate('grading')}
                          className="text-xs font-semibold text-[#0B1F3A] hover:underline cursor-pointer"
                        >
                          Buka Penilaian Terpadu →
                        </button>
                      </div>
                      {list.length === 0 ? (
                        <div className="p-10 text-center text-xs text-slate-500">
                          Belum ada penugasan mata pelajaran untuk akun Anda pada tahun pelajaran aktif. Hubungi Administrator.
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                                <th className="py-2.5 px-4">Kelas</th>
                                <th className="py-2.5 px-4">Mata Pelajaran</th>
                                <th className="py-2.5 px-4 text-right">Murid</th>
                                <th className="py-2.5 px-4 text-right">Lengkap</th>
                                <th className="py-2.5 px-4 text-right">Belum Lengkap</th>
                                <th className="py-2.5 px-4 text-right">Persentase</th>
                                <th className="py-2.5 px-4">Status Penilaian</th>
                              </tr>
                            </thead>
                            <tbody>
                              {list.map((item) => (
                                <tr key={item.assignmentId} className="border-b border-slate-100 hover:bg-slate-50">
                                  <td className="py-3 px-4 font-bold text-[#0B1F3A]">{item.className}</td>
                                  <td className="py-3 px-4 font-medium text-slate-900">{item.subjectName}</td>
                                  <td className="py-3 px-4 text-right font-mono">{item.studentCount}</td>
                                  <td className="py-3 px-4 text-right font-mono text-emerald-700">{item.completeCount}</td>
                                  <td className="py-3 px-4 text-right font-mono text-amber-700">{item.incompleteCount}</td>
                                  <td className="py-3 px-4 text-right font-mono font-semibold">{item.completionPct}%</td>
                                  <td className="py-3 px-4 font-semibold text-slate-700">{item.status}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </>
                );
              })()}
            </div>
          )}

          {/* ==================== WALI KELAS DASHBOARD ==================== */}
          {activePersona === 'wali_kelas' && (
            <div className="space-y-6">
              {!data.homeroomSummary ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
                  <p className="text-sm font-semibold text-[#0B1F3A]">
                    Anda belum ditetapkan sebagai Wali Kelas pada tahun pelajaran aktif.
                  </p>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <StatCard
                      label="Kelas Tanggung Jawab"
                      value={data.homeroomSummary.className}
                      sub={`${data.homeroomSummary.studentCount} murid · ${data.homeroomSummary.subjectCount} mata pelajaran`}
                      icon={<School className="w-5 h-5 text-[#0B1F3A]" />}
                    />
                    <StatCard
                      label="Kelengkapan Nilai"
                      value={`${data.homeroomSummary.completionPct}%`}
                      sub={`${data.homeroomSummary.completeSlots} lengkap · ${data.homeroomSummary.incompleteSlots} belum lengkap`}
                      icon={<CheckCircle2 className="w-5 h-5 text-emerald-700" />}
                    />
                    <StatCard
                      label="Rata-rata Kelas"
                      value={formatScoreId(data.homeroomSummary.classAverage)}
                      sub={`Ketuntasan belajar: ${data.homeroomSummary.passingPct}%`}
                      icon={<BookOpen className="w-5 h-5 text-[#0B1F3A]" />}
                    />
                    <StatCard
                      label="Status Peringkat"
                      value={data.homeroomSummary.isRankingFinal ? 'FINAL' : 'BELUM FINAL'}
                      sub={
                        data.homeroomSummary.isRankingFinal
                          ? 'Siap cetak rapor & sertifikat'
                          : 'Menunggu seluruh nilai wajib lengkap'
                      }
                      icon={<Award className="w-5 h-5 text-[#C69214]" />}
                    />
                  </div>

                  {/* Interactive Recharts BarChart: Subject Averages Comparison */}
                  <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-bold text-[#0B1F3A] flex items-center gap-2">
                          <BarChart3 className="w-4 h-4 text-[#C69214]" />
                          Perbandingan Rata-rata Nilai Antar Mata Pelajaran — Kelas {data.homeroomSummary.className}
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Arahkan kursor atau klik batang mata pelajaran untuk melihat detail guru pengampu, KKTP, dan ketuntasan belajar.
                        </p>
                      </div>
                      <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-[11px] shrink-0">
                        <button
                          type="button"
                          onClick={() => setChartSort('default')}
                          className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                            chartSort === 'default'
                              ? 'bg-[#0B1F3A] text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Urut Mapel
                        </button>
                        <button
                          type="button"
                          onClick={() => setChartSort('desc')}
                          className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                            chartSort === 'desc'
                              ? 'bg-[#0B1F3A] text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Tertinggi
                        </button>
                        <button
                          type="button"
                          onClick={() => setChartSort('asc')}
                          className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                            chartSort === 'asc'
                              ? 'bg-[#0B1F3A] text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Terendah
                        </button>
                      </div>
                    </div>

                    {homeroomChartData.length === 0 ? (
                      <div className="py-12 text-center text-xs text-slate-500">
                        Belum ada mata pelajaran yang terhubung dengan kelas {data.homeroomSummary.className}.
                      </div>
                    ) : (
                      <>
                        <div className="w-full h-[320px]">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart
                              data={homeroomChartData}
                              margin={{ top: 14, right: 16, left: 0, bottom: 16 }}
                            >
                              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                              <XAxis
                                dataKey="subjectCode"
                                tick={{ fill: '#334155', fontSize: 11, fontWeight: 600 }}
                                axisLine={{ stroke: '#CBD5E1' }}
                                tickLine={false}
                                interval={0}
                                angle={homeroomChartData.length > 10 ? -25 : 0}
                                textAnchor={homeroomChartData.length > 10 ? 'end' : 'middle'}
                                height={homeroomChartData.length > 10 ? 48 : 30}
                              />
                              <YAxis
                                domain={[0, 100]}
                                tick={{ fill: '#64748B', fontSize: 11 }}
                                axisLine={false}
                                tickLine={false}
                              />
                              <ReferenceLine
                                y={75}
                                stroke="#C69214"
                                strokeDasharray="4 4"
                                label={{
                                  value: 'KKTP 75',
                                  position: 'insideTopRight',
                                  fill: '#966B0B',
                                  fontSize: 10,
                                  fontWeight: 600,
                                }}
                              />
                              <Tooltip
                                cursor={{ fill: 'rgba(11, 31, 58, 0.05)' }}
                                content={({ active, payload }) => {
                                  if (!active || !payload || !payload.length) return null;
                                  const row = payload[0].payload as HomeroomSubjectAverage;
                                  return (
                                    <div className="bg-white border border-slate-200 rounded-lg shadow-lg p-3 text-xs space-y-1 max-w-xs">
                                      <p className="font-bold text-[#0B1F3A]">
                                        {row.subjectName} ({row.subjectCode})
                                      </p>
                                      <p className="text-slate-500">Guru: {row.teacherName}</p>
                                      <div className="pt-1 border-t border-slate-100 grid grid-cols-2 gap-x-4 gap-y-0.5 font-mono tabular-nums">
                                        <span className="text-slate-500">Rata-rata:</span>
                                        <span className="font-bold text-[#0B1F3A] text-right">
                                          {formatScoreId(row.averageScore)}
                                        </span>
                                        <span className="text-slate-500">KKTP:</span>
                                        <span className="text-right">{row.kktp}</span>
                                        <span className="text-slate-500">Tertinggi / Terendah:</span>
                                        <span className="text-right">
                                          {formatScoreId(row.highestScore)} / {formatScoreId(row.lowestScore)}
                                        </span>
                                        <span className="text-slate-500">Dinilai:</span>
                                        <span className="text-right">
                                          {row.gradedCount}/{row.studentCount} murid
                                        </span>
                                        <span className="text-slate-500">Ketuntasan:</span>
                                        <span className="text-right font-semibold text-emerald-700">
                                          {row.passingPct}% ({row.passingCount} murid)
                                        </span>
                                      </div>
                                    </div>
                                  );
                                }}
                              />
                              <Bar
                                dataKey="chartScore"
                                name="Rata-rata Nilai"
                                radius={[5, 5, 0, 0]}
                                maxBarSize={38}
                                onClick={(entry: any) => {
                                  if (entry && entry.payload) {
                                    setSelectedSubject(entry.payload as HomeroomSubjectAverage);
                                  }
                                }}
                                className="cursor-pointer"
                              >
                                {homeroomChartData.map((entry) => {
                                  const fill =
                                    entry.averageScore === null
                                      ? '#CBD5E1'
                                      : entry.subjectId === highestAvgSubjectId
                                        ? '#C69214'
                                        : entry.averageScore >= entry.kktp
                                          ? '#0B1F3A'
                                          : '#D97706';
                                  return <Cell key={entry.subjectId} fill={fill} />;
                                })}
                              </Bar>
                            </BarChart>
                          </ResponsiveContainer>
                        </div>

                        {/* Legend & Selected Subject Inspector */}
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-[11px] text-slate-600">
                          <div className="flex flex-wrap items-center gap-4">
                            <span className="inline-flex items-center gap-1.5">
                              <span className="w-2.5 h-2.5 rounded-sm bg-[#C69214]" />
                              Rata-rata Tertinggi
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <span className="w-2.5 h-2.5 rounded-sm bg-[#0B1F3A]" />
                              Tuntas (≥ KKTP)
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <span className="w-2.5 h-2.5 rounded-sm bg-[#D97706]" />
                              Di Bawah KKTP
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <span className="w-2.5 h-2.5 rounded-sm bg-[#CBD5E1]" />
                              Belum Ada Nilai Akhir
                            </span>
                          </div>
                          {data.homeroomSummary.completeSlots === 0 && (
                            <span className="text-amber-700 font-medium">
                              Grafik akan otomatis terisi setelah guru menginput nilai akhir mata pelajaran.
                            </span>
                          )}
                        </div>

                        {selectedSubject && (
                          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                            <div>
                              <p className="font-bold text-[#0B1F3A]">
                                {selectedSubject.subjectName} ({selectedSubject.subjectCode})
                              </p>
                              <p className="text-slate-600 mt-0.5">
                                Guru: {selectedSubject.teacherName} · Rata-rata:{' '}
                                <strong className="font-mono text-[#0B1F3A]">
                                  {formatScoreId(selectedSubject.averageScore)}
                                </strong>{' '}
                                · Ketuntasan:{' '}
                                <strong className="font-mono">{selectedSubject.passingPct}%</strong>{' '}
                                ({selectedSubject.gradedCount}/{selectedSubject.studentCount} murid dinilai)
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => onNavigate('leger')}
                              className="px-3 py-1.5 font-semibold text-[#0B1F3A] bg-white border border-slate-300 hover:bg-slate-100 rounded-lg whitespace-nowrap cursor-pointer"
                            >
                              Lihat di Leger →
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <h2 className="text-sm font-bold text-[#0B1F3A] mb-3">
                        Peringkat Teratas Kelas {data.homeroomSummary.className}
                      </h2>
                      {data.homeroomSummary.topThree.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          Peringkat akan tampil otomatis setelah seluruh nilai mata pelajaran wajib murid dinyatakan lengkap.
                        </p>
                      ) : (
                        <div className="space-y-2.5">
                          {data.homeroomSummary.topThree.map((st: any) => (
                            <div
                              key={st.studentId}
                              className="flex items-center justify-between py-2.5 px-3 rounded-lg bg-slate-50 border border-slate-100 text-xs"
                            >
                              <div className="flex items-center gap-3">
                                <span className="font-mono font-bold text-[#966B0B]">
                                  Juara {st.rank}
                                </span>
                                <span className="font-semibold text-slate-900">{st.studentName}</span>
                              </div>
                              <span className="font-mono font-bold text-[#0B1F3A]">
                                {formatScoreId(st.averageScore)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
                      <div>
                        <h2 className="text-sm font-bold text-[#0B1F3A] mb-1">
                          Akses Cepat Wali Kelas
                        </h2>
                        <p className="text-xs text-slate-500">
                          Pantau kelengkapan input nilai guru mata pelajaran, cetak leger kelas, atau unduh seluruh rapor kelas sekaligus dalam satu PDF gabungan.
                        </p>
                      </div>
                      <div className="space-y-2.5">
                        <button
                          type="button"
                          disabled={exportingClassPdf}
                          onClick={handleDownloadAllHomeroomRapor}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold bg-[#C69214] hover:bg-[#B4820E] disabled:opacity-60 text-[#071426] rounded-lg transition-colors cursor-pointer"
                        >
                          <FileDown className="w-4 h-4" />
                          {exportingClassPdf
                            ? 'Menyiapkan PDF Rapor Gabungan...'
                            : `Unduh Semua Rapor Kelas ${data.homeroomSummary.className} (1 PDF Gabungan)`}
                        </button>
                        <div className="grid grid-cols-2 gap-2.5">
                          <button
                            type="button"
                            onClick={() => onNavigate('monitoring')}
                            className="px-3.5 py-2.5 text-xs font-semibold border border-slate-200 hover:bg-slate-50 rounded-lg text-left text-[#0B1F3A] cursor-pointer"
                          >
                            Monitoring Penilaian →
                          </button>
                          <button
                            type="button"
                            onClick={() => onNavigate('leger')}
                            className="px-3.5 py-2.5 text-xs font-semibold border border-slate-200 hover:bg-slate-50 rounded-lg text-left text-[#0B1F3A] cursor-pointer"
                          >
                            Leger Kelas →
                          </button>
                          <button
                            type="button"
                            onClick={() => onNavigate('rankings')}
                            className="px-3.5 py-2.5 text-xs font-semibold border border-slate-200 hover:bg-slate-50 rounded-lg text-left text-[#0B1F3A] cursor-pointer"
                          >
                            Peringkat Kelas →
                          </button>
                          <button
                            type="button"
                            onClick={() => onNavigate('rapor')}
                            className="px-3.5 py-2.5 text-xs font-semibold bg-[#0B1F3A] text-white hover:bg-[#132C4E] rounded-lg text-left cursor-pointer"
                          >
                            Cetak Rapor Murid →
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  sub,
  icon,
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-medium text-slate-500">{label}</p>
        <p className="text-2xl font-bold font-mono tabular-nums text-[#0B1F3A] mt-1 truncate">
          {value}
        </p>
        <p className="text-[11px] text-slate-500 mt-1 truncate">{sub}</p>
      </div>
      <div className="w-10 h-10 rounded-lg bg-[#F0F4FA] flex items-center justify-center shrink-0">
        {icon}
      </div>
    </div>
  );
}
