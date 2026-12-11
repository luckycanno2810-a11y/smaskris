import React, { useEffect, useState } from 'react';
import {
  FileSpreadsheet,
  Printer,
  Award,
  Eye,
  AlertTriangle,
  CheckCircle2,
  Save,
  FileDown,
} from 'lucide-react';
import {
  AcademicYear,
  AuthUser,
  ClassRoom,
  LegerResponse,
  LegerStudentRow,
  SchoolSettings,
  Semester,
} from '../types/academic';
import { apiFetch } from '../lib/api';
import { formatScoreId } from '../lib/grading';
import {
  downloadCertificatePdf,
  downloadCombinedClassRaporPdf,
  downloadLegerPdf,
  downloadRaporPdf,
  exportLegerXlsx,
} from '../lib/exporters';
import { useToast } from './ToastContext';
import { RaporPreviewModal } from './RaporPreviewModal';
import { SchoolLogo } from './SchoolLogo';
import { subscribeRealtime } from '../lib/realtime';

// ==================== 1. MONITORING PENILAIAN ====================

export function MonitoringView({
  school,
  academicYears,
  semesters,
  classes,
  fixedClassId,
}: {
  school: SchoolSettings;
  academicYears: AcademicYear[];
  semesters: Semester[];
  classes: ClassRoom[];
  fixedClassId?: string | null;
}) {
  const [yearId, setYearId] = useState(school.activeAcademicYearId);
  const [semesterId, setSemesterId] = useState(school.activeSemesterId);
  const [classId, setClassId] = useState(fixedClassId || '');
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchMonitoring = () => {
      setLoading(true);
      const q = new URLSearchParams({ academicYearId: yearId, semesterId });
      if (classId) q.set('classId', classId);
      apiFetch<{ items: any[] }>(`/api/monitoring?${q.toString()}`)
        .then((res) => setItems(res.items))
        .finally(() => setLoading(false));
    };
    fetchMonitoring();
    return subscribeRealtime((msg) => {
      if (
        msg.type === 'grades:updated' ||
        msg.type === 'cp:updated' ||
        msg.type === 'descriptions:updated' ||
        msg.type === 'students:updated'
      ) {
        fetchMonitoring();
      }
    });
  }, [yearId, semesterId, classId]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Monitoring Kelengkapan Penilaian</h1>
          <p className="text-xs text-slate-500">
            Pantau progres input nilai Formatif/Sumatif/SAS, CP, dan persetujuan deskripsi rapor oleh setiap guru mata pelajaran.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={yearId}
            onChange={(e) => setYearId(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            {academicYears.map((y) => (
              <option key={y.id} value={y.id}>{y.name}</option>
            ))}
          </select>
          <select
            value={semesterId}
            onChange={(e) => setSemesterId(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            {semesters
              .filter((s) => s.academicYearId === yearId)
              .map((s) => (
                <option key={s.id} value={s.id}>Semester {s.name}</option>
              ))}
          </select>
          {!fixedClassId && (
            <select
              value={classId}
              onChange={(e) => setClassId(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Semua Kelas</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <p className="p-10 text-center text-xs text-slate-500">Memuat data monitoring...</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                  <th className="py-2.5 px-4">Kelas</th>
                  <th className="py-2.5 px-4">Mata Pelajaran</th>
                  <th className="py-2.5 px-4">Guru Pengampu</th>
                  <th className="py-2.5 px-4 text-right">Lengkap / Total</th>
                  <th className="py-2.5 px-4 text-right">CP</th>
                  <th className="py-2.5 px-4 text-right">Deskripsi Disetujui</th>
                  <th className="py-2.5 px-4">Status</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr key={`${it.classId}-${it.subjectId}`} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-bold text-[#0B1F3A]">{it.className}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{it.subjectName}</td>
                    <td className="py-2.5 px-4 text-slate-600">
                      {it.teacherName === 'Belum Diatur' ? (
                        <span className="text-amber-700 italic">Belum Diatur</span>
                      ) : (
                        it.teacherName
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {it.completeCount}/{it.studentCount} ({it.completionPct}%)
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{it.cpCount}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {it.approvedDescCount}/{it.studentCount}
                    </td>
                    <td className="py-2.5 px-4 font-semibold">
                      <span
                        className={
                          it.status === 'LENGKAP'
                            ? 'text-emerald-700'
                            : it.status === 'PROSES PENILAIAN'
                              ? 'text-blue-700'
                              : 'text-slate-500'
                        }
                      >
                        {it.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ==================== 2. LEGER NILAI OTOMATIS ====================

export function LegerView({
  school,
  academicYears,
  semesters,
  classes,
  fixedClassId,
}: {
  school: SchoolSettings;
  academicYears: AcademicYear[];
  semesters: Semester[];
  classes: ClassRoom[];
  fixedClassId?: string | null;
}) {
  const { notify } = useToast();
  const [yearId, setYearId] = useState(school.activeAcademicYearId);
  const [semesterId, setSemesterId] = useState(school.activeSemesterId);
  const [classId, setClassId] = useState(fixedClassId || classes[0]?.id || '');
  const [leger, setLeger] = useState<LegerResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const [exporting, setExporting] = useState<'pdf' | 'xlsx' | null>(null);

  useEffect(() => {
    if (!classId) return;
    const fetchLeger = () => {
      setLoading(true);
      apiFetch<{ leger: LegerResponse }>(
        `/api/leger?classId=${encodeURIComponent(classId)}&semesterId=${encodeURIComponent(semesterId)}&academicYearId=${encodeURIComponent(yearId)}`
      )
        .then((res) => setLeger(res.leger))
        .catch((err) => notify('error', 'Gagal memuat leger', err.message))
        .finally(() => setLoading(false));
    };
    fetchLeger();
    return subscribeRealtime((msg) => {
      if (
        msg.type === 'grades:updated' ||
        msg.type === 'students:updated' ||
        msg.type === 'bootstrap:updated'
      ) {
        fetchLeger();
      }
    });
  }, [classId, semesterId, yearId, notify]);

  const handleExportExcel = async () => {
    if (!leger) return;
    setExporting('xlsx');
    try {
      await exportLegerXlsx(school, leger);
      notify(
        'success',
        `Leger Excel resmi kelas ${leger.classRoom.name} berhasil diunduh`
      );
    } catch (err: any) {
      notify('error', 'Gagal mengekspor Leger Excel', err.message);
    } finally {
      setExporting(null);
    }
  };

  const handleExportPdf = async () => {
    if (!leger) return;
    setExporting('pdf');
    try {
      await downloadLegerPdf(school, leger);
      notify(
        'success',
        `Leger PDF resmi kelas ${leger.classRoom.name} berhasil diunduh`
      );
    } catch (err: any) {
      notify('error', 'Gagal mencetak Leger PDF', err.message);
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Leger Nilai Otomatis</h1>
          <p className="text-xs text-slate-500">
            Menggabungkan seluruh nilai akhir mata pelajaran yang berlaku untuk kelas terpilih. Murid diurutkan berdasarkan abjad; nilai belum lengkap tidak dihitung nol.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={yearId}
            onChange={(e) => setYearId(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            {academicYears.map((y) => (
              <option key={y.id} value={y.id}>{y.name}</option>
            ))}
          </select>
          <select
            value={semesterId}
            onChange={(e) => setSemesterId(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            {semesters
              .filter((s) => s.academicYearId === yearId)
              .map((s) => (
                <option key={s.id} value={s.id}>Semester {s.name}</option>
              ))}
          </select>
          {!fixedClassId && (
            <select
              value={classId}
              onChange={(e) => setClassId(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white font-semibold text-[#0B1F3A]"
            >
              {classes.map((c) => (
                <option key={c.id} value={c.id}>Kelas {c.name}</option>
              ))}
            </select>
          )}
          {leger && (
            <>
              <button
                type="button"
                disabled={exporting !== null}
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                {exporting === 'xlsx' ? 'Menyiapkan Excel...' : 'Ekspor Excel Resmi'}
              </button>
              <button
                type="button"
                disabled={exporting !== null}
                onClick={handleExportPdf}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] disabled:opacity-50 rounded-lg cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                {exporting === 'pdf' ? 'Menyiapkan PDF...' : 'Cetak Leger PDF Resmi'}
              </button>
            </>
          )}
        </div>
      </div>

      {!fixedClassId && classes.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {classes.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setClassId(c.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                classId === c.id
                  ? 'bg-[#0B1F3A] text-[#F3D58D] border-[#0B1F3A]'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {c.name}
            </button>
          ))}
        </div>
      )}

      {loading && (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
          Menghitung leger kelas...
        </div>
      )}

      {!loading && leger && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <strong className="text-[#0B1F3A]">Kelas {leger.classRoom.name}</strong> · Wali Kelas:{' '}
              <span>{leger.classRoom.homeroomTeacherName || 'Belum diatur'}</span> ·{' '}
              <span className="font-mono">{leger.subjects.length}</span> mata pelajaran berlaku
            </div>
            <div className={leger.isRankingFinal ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-medium'}>
              {leger.isRankingFinal
                ? 'Seluruh nilai wajib lengkap — Peringkat Final'
                : `${leger.incompleteStudentCount} murid masih memiliki nilai wajib belum lengkap`}
            </div>
          </div>

          {leger.rows.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Belum ada murid pada kelas {leger.classRoom.name}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-[#0B1F3A] text-white">
                    <th className="border border-slate-700 px-2.5 py-2 text-center w-9 sticky left-0 bg-[#0B1F3A]">No</th>
                    <th className="border border-slate-700 px-3 py-2 text-left min-w-[175px] sticky left-9 bg-[#0B1F3A]">Nama Murid</th>
                    {leger.subjects.map((s) => (
                      <th
                        key={s.id}
                        title={s.name}
                        className="border border-slate-700 px-2 py-2 text-center font-mono whitespace-nowrap"
                      >
                        {s.code}
                      </th>
                    ))}
                    <th className="border border-slate-700 px-2.5 py-2 text-center bg-[#132C4E]">Rata-rata</th>
                    <th className="border border-slate-700 px-2.5 py-2 text-center bg-[#966B0B]">Peringkat</th>
                    <th className="border border-slate-700 px-3 py-2 text-left min-w-[160px]">Keterangan</th>
                  </tr>
                </thead>
                <tbody>
                  {leger.rows.map((r, i) => (
                    <tr key={r.studentId} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="border-r border-slate-200 px-2 py-2 text-center font-mono text-slate-500 sticky left-0 bg-white">
                        {i + 1}
                      </td>
                      <td className="border-r border-slate-200 px-3 py-2 font-medium text-slate-900 sticky left-9 bg-white whitespace-nowrap">
                        {r.studentName}
                      </td>
                      {leger.subjects.map((s) => {
                        const sc = r.subjectScores[s.id];
                        const val = sc?.finalScore;
                        const belowKktp = sc?.status === 'BELUM TUNTAS';
                        return (
                          <td
                            key={s.id}
                            className={`border-r border-slate-200 px-2 py-2 text-right font-mono tabular-nums ${
                              belowKktp ? 'text-red-700 bg-red-50/40 font-semibold' : 'text-slate-800'
                            }`}
                          >
                            {val !== null && val !== undefined ? formatScoreId(val) : '—'}
                          </td>
                        );
                      })}
                      <td className="border-r border-slate-200 px-2.5 py-2 text-right font-mono font-bold tabular-nums text-[#0B1F3A] bg-[#FDF9EF]">
                        {formatScoreId(r.averageScore)}
                      </td>
                      <td className="border-r border-slate-200 px-2.5 py-2 text-center font-mono font-bold text-[#966B0B]">
                        {r.rank ?? '—'}
                      </td>
                      <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{r.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ==================== 3. SISTEM PERINGKAT (KELAS & PARALEL) ====================

export function RankingsView({
  user,
  school,
  academicYears,
  semesters,
  classes,
  fixedClassId,
}: {
  user: AuthUser;
  school: SchoolSettings;
  academicYears: AcademicYear[];
  semesters: Semester[];
  classes: ClassRoom[];
  fixedClassId?: string | null;
}) {
  const [yearId, setYearId] = useState(school.activeAcademicYearId);
  const [semesterId, setSemesterId] = useState(school.activeSemesterId);
  const [mode, setMode] = useState<'kelas' | 'paralel'>('kelas');
  const [classId, setClassId] = useState(fixedClassId || classes[0]?.id || '');
  const [gradeLevel, setGradeLevel] = useState('');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const canParallel = user.role === 'admin' || user.role === 'kepala_sekolah';

  useEffect(() => {
    const fetchRankings = () => {
      setLoading(true);
      const q = new URLSearchParams({
        academicYearId: yearId,
        semesterId,
        mode: canParallel ? mode : 'kelas',
      });
      if ((canParallel ? mode : 'kelas') === 'kelas' && classId) q.set('classId', classId);
      if (mode === 'paralel' && gradeLevel) q.set('gradeLevel', gradeLevel);

      apiFetch(`/api/rankings?${q.toString()}`)
        .then((res) => setData(res))
        .finally(() => setLoading(false));
    };
    fetchRankings();
    return subscribeRealtime((msg) => {
      if (msg.type === 'grades:updated' || msg.type === 'students:updated') {
        fetchRankings();
      }
    });
  }, [yearId, semesterId, mode, classId, gradeLevel, canParallel]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Peringkat Akademik Murid</h1>
          <p className="text-xs text-slate-500">
            Murid baru masuk peringkat final setelah seluruh nilai mata pelajaran wajib lengkap. Rata-rata yang sama memperoleh peringkat yang sama.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canParallel && (
            <div className="inline-flex p-0.5 bg-slate-200 rounded-lg">
              <button
                type="button"
                onClick={() => setMode('kelas')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                  mode === 'kelas' ? 'bg-[#0B1F3A] text-white' : 'text-slate-700'
                }`}
              >
                Peringkat Kelas
              </button>
              <button
                type="button"
                onClick={() => setMode('paralel')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                  mode === 'paralel' ? 'bg-[#0B1F3A] text-white' : 'text-slate-700'
                }`}
              >
                Peringkat Paralel
              </button>
            </div>
          )}

          <select
            value={yearId}
            onChange={(e) => setYearId(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            {academicYears.map((y) => (
              <option key={y.id} value={y.id}>{y.name}</option>
            ))}
          </select>
          <select
            value={semesterId}
            onChange={(e) => setSemesterId(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            {semesters
              .filter((s) => s.academicYearId === yearId)
              .map((s) => (
                <option key={s.id} value={s.id}>Semester {s.name}</option>
              ))}
          </select>

          {mode === 'kelas' && !fixedClassId && (
            <select
              value={classId}
              onChange={(e) => setClassId(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {classes.map((c) => (
                <option key={c.id} value={c.id}>Kelas {c.name}</option>
              ))}
            </select>
          )}

          {mode === 'paralel' && (
            <select
              value={gradeLevel}
              onChange={(e) => setGradeLevel(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Semua Tingkat (X–XII)</option>
              <option value="X">Tingkat X</option>
              <option value="XI">Tingkat XI</option>
              <option value="XII">Tingkat XII</option>
            </select>
          )}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading || !data ? (
          <p className="p-10 text-center text-xs text-slate-500">Menghitung peringkat...</p>
        ) : data.rows.length === 0 ? (
          <p className="p-10 text-center text-xs text-slate-500">Belum ada data murid untuk diperingkatkan.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                  <th className="py-2.5 px-4 text-center w-20">Peringkat</th>
                  <th className="py-2.5 px-4">Nama Murid</th>
                  <th className="py-2.5 px-4">Kelas</th>
                  <th className="py-2.5 px-4 text-right">Mapel Wajib Lengkap</th>
                  <th className="py-2.5 px-4 text-right">Rata-rata</th>
                  <th className="py-2.5 px-4">Status Peringkat</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r: LegerStudentRow) => (
                  <tr key={r.studentId} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className="py-3 px-4 text-center font-mono font-bold text-sm text-[#966B0B]">
                      {r.rank ? `#${r.rank}` : '—'}
                    </td>
                    <td className="py-3 px-4 font-semibold text-[#0B1F3A]">{r.studentName}</td>
                    <td className="py-3 px-4 text-slate-700">{r.className}</td>
                    <td className="py-3 px-4 text-right font-mono">
                      {r.completedMandatoryCount} / {r.totalMandatoryCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-[#0B1F3A] tabular-nums">
                      {formatScoreId(r.averageScore)}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={
                          r.rankingStatus === 'FINAL'
                            ? 'text-emerald-700 font-semibold'
                            : 'text-amber-700 font-medium'
                        }
                      >
                        {r.rankingStatus}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ==================== 4. SERTIFIKAT PERINGKAT PDF ====================

export function CertificatesView({
  school,
  academicYears,
  semesters,
  classes,
}: {
  school: SchoolSettings;
  academicYears: AcademicYear[];
  semesters: Semester[];
  classes: ClassRoom[];
}) {
  const { notify } = useToast();
  const [yearId, setYearId] = useState(school.activeAcademicYearId);
  const [semesterId, setSemesterId] = useState(school.activeSemesterId);
  const [classId, setClassId] = useState(classes[0]?.id || '');
  const [leger, setLeger] = useState<LegerResponse | null>(null);
  const [previewStudent, setPreviewStudent] = useState<LegerStudentRow | null>(null);

  useEffect(() => {
    if (!classId) return;
    apiFetch<{ leger: LegerResponse }>(
      `/api/leger?classId=${encodeURIComponent(classId)}&semesterId=${encodeURIComponent(semesterId)}&academicYearId=${encodeURIComponent(yearId)}`
    ).then((res) => {
      setLeger(res.leger);
      const top = res.leger.rows
        .filter((r) => r.rank !== null && r.rank <= 3)
        .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))[0];
      setPreviewStudent(top || null);
    });
  }, [classId, semesterId, yearId]);

  const topThree = leger
    ? leger.rows
        .filter((r) => r.rank !== null && r.rank <= 3)
        .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))
    : [];

  const allRanked = leger
    ? leger.rows
        .filter((r) => r.rank !== null)
        .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))
    : [];

  const canIssue = Boolean(leger?.isRankingFinal && topThree.length > 0);

  const handlePrint = async (targets: LegerStudentRow[]) => {
    if (!leger || !canIssue) {
      notify('warning', 'Sertifikat belum dapat diterbitkan', 'Peringkat kelas harus ditetapkan secara final terlebih dahulu.');
      return;
    }
    await downloadCertificatePdf(
      school,
      targets,
      leger.classRoom.name,
      leger.classRoom.homeroomTeacherName || '_______________________',
      leger.semester.name,
      leger.academicYear.name
    );
    notify('success', 'Sertifikat PDF berhasil dibuat');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Cetak Sertifikat Peringkat PDF</h1>
          <p className="text-xs text-slate-500">
            Sertifikat penghargaan otomatis dalam warna navy, putih, dan emas. Hanya diterbitkan setelah peringkat kelas ditetapkan final.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={yearId}
            onChange={(e) => setYearId(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            {academicYears.map((y) => (
              <option key={y.id} value={y.id}>{y.name}</option>
            ))}
          </select>
          <select
            value={semesterId}
            onChange={(e) => setSemesterId(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            {semesters
              .filter((s) => s.academicYearId === yearId)
              .map((s) => (
                <option key={s.id} value={s.id}>Semester {s.name}</option>
              ))}
          </select>
          <select
            value={classId}
            onChange={(e) => setClassId(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            {classes.map((c) => (
              <option key={c.id} value={c.id}>Kelas {c.name}</option>
            ))}
          </select>
        </div>
      </div>

      {leger && !leger.isRankingFinal && (
        <div className="flex items-start gap-2.5 p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <strong>Peringkat Kelas {leger.classRoom.name} Belum Final.</strong>{' '}
            {leger.rows.length === 0
              ? 'Belum ada murid terdaftar pada kelas ini.'
              : `${leger.incompleteStudentCount} murid masih memiliki nilai mata pelajaran wajib yang belum lengkap. Sertifikat baru dapat diterbitkan setelah seluruh nilai lengkap.`}
          </div>
        </div>
      )}

      {leger && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Top 3 & Print actions */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#0B1F3A]">Penerima Juara 1, 2, dan 3</h2>
              <button
                type="button"
                disabled={!canIssue}
                onClick={() => handlePrint(topThree)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] disabled:opacity-40 rounded-lg cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Cetak Juara 1–3
              </button>
            </div>

            {topThree.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                Belum ada penerima juara final pada kelas ini.
              </p>
            ) : (
              <div className="space-y-2.5">
                {topThree.map((st) => (
                  <div
                    key={st.studentId}
                    onClick={() => setPreviewStudent(st)}
                    className={`p-3.5 rounded-lg border cursor-pointer transition-colors flex items-center justify-between gap-3 ${
                      previewStudent?.studentId === st.studentId
                        ? 'border-[#C69214] bg-[#FDF9EF]'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <p className="text-xs font-mono font-bold text-[#966B0B]">JUARA {st.rank}</p>
                      <p className="text-sm font-bold text-[#0B1F3A]">{st.studentName}</p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        Rata-rata: {formatScoreId(st.averageScore)}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={!canIssue}
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePrint([st]);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
                    >
                      PDF
                    </button>
                  </div>
                ))}
              </div>
            )}

            {allRanked.length > 0 && (
              <div className="pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={!canIssue}
                  onClick={() => handlePrint(allRanked)}
                  className="w-full py-2 px-4 text-xs font-semibold border border-[#0B1F3A] text-[#0B1F3A] hover:bg-[#F0F4FA] disabled:opacity-40 rounded-lg cursor-pointer"
                >
                  Cetak Seluruh Sertifikat Kelas {leger.classRoom.name} ({allRanked.length} Murid)
                </button>
              </div>
            )}
          </div>

          {/* Right: Live Ceremonial Navy-White-Gold Certificate Preview */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs font-semibold text-slate-500 mb-3">Pratinjau Desain Sertifikat</p>
            <div className="border-4 border-[#0B1F3A] p-2 bg-white">
              <div className="border-2 border-[#C69214] p-6 sm:p-8 text-center space-y-3 relative">
                <div className="flex justify-center">
                  <SchoolLogo src={school.logoUrl} size="lg" />
                </div>
                <p className="text-xs font-serif font-bold tracking-widest text-[#0B1F3A]">
                  {school.schoolName.toUpperCase()}
                </p>
                <h3 className="text-2xl sm:text-3xl font-serif font-bold text-[#C69214] tracking-wide">
                  SERTIFIKAT PENGHARGAAN
                </h3>
                <div className="w-32 h-0.5 bg-[#C69214] mx-auto" />
                <p className="text-xs text-slate-600 pt-1">Diberikan kepada:</p>
                <p className="text-xl sm:text-2xl font-serif font-bold text-[#0B1F3A]">
                  {previewStudent?.studentName.toUpperCase() || '[NAMA MURID]'}
                </p>
                <p className="text-xs text-slate-600">
                  Kelas: <strong>{leger.classRoom.name}</strong>
                </p>
                <p className="text-xs text-slate-600">Sebagai:</p>
                <div className="inline-block px-6 py-1.5 bg-[#FDF9EF] border border-[#C69214] rounded">
                  <span className="text-base font-serif font-bold text-[#0B1F3A]">
                    JUARA {previewStudent?.rank ?? '[PERINGKAT]'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 max-w-md mx-auto pt-1 leading-relaxed">
                  Atas prestasi akademik yang diraih pada Semester {leger.semester.name} Tahun
                  Pelajaran {leger.academicYear.name}.
                </p>
                <p className="text-xs font-bold text-[#0B1F3A]">{school.schoolName.toUpperCase()}</p>

                <div className="grid grid-cols-2 gap-6 pt-6 text-[11px] text-[#0B1F3A]">
                  <div>
                    <p>Kepala Sekolah,</p>
                    <div className="h-12" />
                    <p className="font-bold">{school.principalName}</p>
                  </div>
                  <div>
                    <p>Wali Kelas {leger.classRoom.name},</p>
                    <div className="h-12" />
                    <p className="font-bold">
                      {leger.classRoom.homeroomTeacherName || '____________________'}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ==================== 5. CETAK RAPOR MURID ====================

export function RaporCenterView({
  user,
  school,
  academicYears,
  semesters,
  classes,
  fixedClassId,
}: {
  user: AuthUser;
  school: SchoolSettings;
  academicYears: AcademicYear[];
  semesters: Semester[];
  classes: ClassRoom[];
  fixedClassId?: string | null;
}) {
  const { notify } = useToast();
  const [yearId, setYearId] = useState(school.activeAcademicYearId);
  const [semesterId, setSemesterId] = useState(school.activeSemesterId);
  const [classId, setClassId] = useState(fixedClassId || classes[0]?.id || '');
  const [leger, setLeger] = useState<LegerResponse | null>(null);
  const [previewStudentId, setPreviewStudentId] = useState<string | null>(null);
  const [noteStudent, setNoteStudent] = useState<LegerStudentRow | null>(null);
  const [noteText, setNoteText] = useState('');
  const [sick, setSick] = useState(0);
  const [permit, setPermit] = useState(0);
  const [absent, setAbsent] = useState(0);
  const [downloadingAllPdf, setDownloadingAllPdf] = useState(false);

  const canEditNote =
    user.role === 'admin' || (Boolean(user.homeroomClassId) && user.homeroomClassId === classId);

  useEffect(() => {
    if (!classId) return;
    apiFetch<{ leger: LegerResponse }>(
      `/api/leger?classId=${encodeURIComponent(classId)}&semesterId=${encodeURIComponent(semesterId)}&academicYearId=${encodeURIComponent(yearId)}`
    ).then((res) => setLeger(res.leger));
  }, [classId, semesterId, yearId]);

  const openNoteEditor = async (st: LegerStudentRow) => {
    setNoteStudent(st);
    const rapor = await apiFetch<any>(
      `/api/rapor/${st.studentId}?semesterId=${encodeURIComponent(semesterId)}&academicYearId=${encodeURIComponent(yearId)}`
    );
    setNoteText(rapor.homeroomNote?.note || '');
    setSick(rapor.homeroomNote?.attendanceSick || 0);
    setPermit(rapor.homeroomNote?.attendancePermit || 0);
    setAbsent(rapor.homeroomNote?.attendanceAbsent || 0);
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteStudent) return;
    try {
      await apiFetch('/api/homeroom-notes', {
        method: 'PUT',
        body: JSON.stringify({
          studentId: noteStudent.studentId,
          classId,
          semesterId,
          academicYearId: yearId,
          note: noteText,
          attendanceSick: sick,
          attendancePermit: permit,
          attendanceAbsent: absent,
        }),
      });
      notify('success', 'Catatan wali kelas disimpan');
      setNoteStudent(null);
    } catch (err: any) {
      notify('error', 'Gagal menyimpan catatan', err.message);
    }
  };

  const handleDirectPdf = async (studentId: string) => {
    try {
      const rapor = await apiFetch<any>(
        `/api/rapor/${studentId}?semesterId=${encodeURIComponent(semesterId)}&academicYearId=${encodeURIComponent(yearId)}`
      );
      await downloadRaporPdf(rapor);
      notify('success', 'Rapor PDF berhasil diunduh');
    } catch (err: any) {
      notify('error', 'Gagal mencetak rapor', err.message);
    }
  };

  const handleCombinedClassPdf = async () => {
    if (!classId) return;
    setDownloadingAllPdf(true);
    try {
      const res = await apiFetch<{
        classRoom: { name: string };
        semester: { name: string };
        academicYear: { name: string };
        rapors: any[];
      }>(
        `/api/rapor/class/${encodeURIComponent(classId)}?semesterId=${encodeURIComponent(semesterId)}&academicYearId=${encodeURIComponent(yearId)}`
      );
      if (!res.rapors || res.rapors.length === 0) {
        notify('warning', 'Belum ada murid di kelas ini');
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
        `Seluruh rapor kelas ${res.classRoom.name} (${res.rapors.length} murid) berhasil diunduh dalam 1 PDF`
      );
    } catch (err: any) {
      notify('error', 'Gagal membuat PDF gabungan rapor kelas', err.message);
    } finally {
      setDownloadingAllPdf(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Pencetakan Rapor Murid</h1>
          <p className="text-xs text-slate-500">
            Pratinjau rapor lengkap, lengkapi catatan wali kelas dan absensi, lalu unduh rapor satuan atau seluruh rapor kelas sekaligus dalam 1 file PDF gabungan.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={yearId}
            onChange={(e) => setYearId(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            {academicYears.map((y) => (
              <option key={y.id} value={y.id}>{y.name}</option>
            ))}
          </select>
          <select
            value={semesterId}
            onChange={(e) => setSemesterId(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            {semesters
              .filter((s) => s.academicYearId === yearId)
              .map((s) => (
                <option key={s.id} value={s.id}>Semester {s.name}</option>
              ))}
          </select>
          {!fixedClassId && (
            <select
              value={classId}
              onChange={(e) => setClassId(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {classes.map((c) => (
                <option key={c.id} value={c.id}>Kelas {c.name}</option>
              ))}
            </select>
          )}
          {leger && leger.rows.length > 0 && (
            <button
              type="button"
              disabled={downloadingAllPdf}
              onClick={handleCombinedClassPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#071426] bg-[#C69214] hover:bg-[#B4820E] disabled:opacity-60 rounded-lg whitespace-nowrap cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" />
              {downloadingAllPdf
                ? 'Menyiapkan PDF Gabungan...'
                : `Unduh Semua Rapor Kelas ${leger.classRoom.name} (${leger.rows.length} Murid)`}
            </button>
          )}
        </div>
      </div>

      {noteStudent && (
        <form onSubmit={handleSaveNote} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#0B1F3A]">
            Catatan Wali Kelas & Kehadiran — {noteStudent.studentName}
          </h3>
          <textarea
            rows={2}
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder="Tulis catatan pembinaan dan apresiasi untuk murid..."
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <div className="grid grid-cols-3 gap-3 max-w-md text-xs">
            <div>
              <label className="block text-slate-600 mb-1">Sakit (hari)</label>
              <input
                type="number"
                min={0}
                value={sick}
                onChange={(e) => setSick(Number(e.target.value))}
                className="w-full px-3 py-1.5 font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Izin (hari)</label>
              <input
                type="number"
                min={0}
                value={permit}
                onChange={(e) => setPermit(Number(e.target.value))}
                className="w-full px-3 py-1.5 font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Alpa (hari)</label>
              <input
                type="number"
                min={0}
                value={absent}
                onChange={(e) => setAbsent(Number(e.target.value))}
                className="w-full px-3 py-1.5 font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setNoteStudent(null)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Simpan Catatan
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {!leger || leger.rows.length === 0 ? (
          <p className="p-10 text-center text-xs text-slate-500">
            Belum ada murid terdaftar pada kelas ini.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                  <th className="py-2.5 px-4 w-10">No</th>
                  <th className="py-2.5 px-4">Nama Murid</th>
                  <th className="py-2.5 px-4 text-right">Mapel Lengkap</th>
                  <th className="py-2.5 px-4 text-right">Rata-rata</th>
                  <th className="py-2.5 px-4 text-center">Peringkat</th>
                  <th className="py-2.5 px-4 text-right">Aksi Rapor</th>
                </tr>
              </thead>
              <tbody>
                {leger.rows.map((r, i) => (
                  <tr key={r.studentId} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono text-slate-500">{i + 1}</td>
                    <td className="py-2.5 px-4 font-semibold text-[#0B1F3A]">{r.studentName}</td>
                    <td className="py-2.5 px-4 text-right font-mono">
                      {r.completedMandatoryCount}/{r.totalMandatoryCount}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold text-[#0B1F3A]">
                      {formatScoreId(r.averageScore)}
                    </td>
                    <td className="py-2.5 px-4 text-center font-mono text-[#966B0B]">
                      {r.rank ?? '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-2">
                      {canEditNote && (
                        <button
                          type="button"
                          onClick={() => openNoteEditor(r)}
                          className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          Catatan Wali
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPreviewStudentId(r.studentId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-[#C69214]/50 bg-[#FDF9EF] text-[#966B0B] rounded-lg hover:bg-[#FBF3DF] cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Pratinjau
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDirectPdf(r.studentId)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#0B1F3A] hover:bg-[#132C4E] text-white font-semibold rounded-lg cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Unduh PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {previewStudentId && (
        <RaporPreviewModal
          studentId={previewStudentId}
          semesterId={semesterId}
          academicYearId={yearId}
          onClose={() => setPreviewStudentId(null)}
        />
      )}
    </div>
  );
}
