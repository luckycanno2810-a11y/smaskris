import React, { useEffect, useState } from 'react';
import {
  Save,
  Plus,
  Trash2,
  Lock,
  Unlock,
  CheckCircle2,
  Upload,
  KeyRound,
  SlidersHorizontal,
} from 'lucide-react';
import {
  AcademicYear,
  AuthUser,
  ClassRoom,
  KktpSetting,
  PredicateRule,
  SchoolSettings,
  Semester,
  Subject,
} from '../types/academic';
import { apiFetch } from '../lib/api';
import { useToast } from './ToastContext';
import { SchoolLogo } from './SchoolLogo';

// ==================== KKTP & PREDIKAT ====================

interface WeightSummaryItem {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  classId: string;
  className: string;
  weightFormatif: number;
  weightSumatif: number;
  weightSas: number;
  isCustom: boolean;
}

const WEIGHT_PRESETS: Array<{ label: string; f: number; s: number; sas: number }> = [
  { label: 'Standar Sekolah (40 / 40 / 20)', f: 40, s: 40, sas: 20 },
  { label: 'Seimbang SAS (30 / 40 / 30)', f: 30, s: 40, sas: 30 },
  { label: 'Fokus Proses (50 / 30 / 20)', f: 50, s: 30, sas: 20 },
  { label: 'Evaluasi Akhir (35 / 35 / 30)', f: 35, s: 35, sas: 30 },
];

export function KktpPredicatesView({
  school,
  academicYears,
  semesters,
  classes,
  subjects,
  onRefreshBootstrap,
}: {
  school: SchoolSettings;
  academicYears: AcademicYear[];
  semesters: Semester[];
  classes: ClassRoom[];
  subjects: Subject[];
  onRefreshBootstrap: () => void;
}) {
  const { notify } = useToast();
  const [yearId, setYearId] = useState(school.activeAcademicYearId);
  const [semesterId, setSemesterId] = useState(school.activeSemesterId);
  const [kktpMap, setKktpMap] = useState<Record<string, number>>({});
  const [predicates, setPredicates] = useState<PredicateRule[]>([]);
  const [bulkValue, setBulkValue] = useState('75');

  // Grading Weight configuration state
  const [weightFormatif, setWeightFormatif] = useState<number>(40);
  const [weightSumatif, setWeightSumatif] = useState<number>(40);
  const [weightSas, setWeightSas] = useState<number>(20);
  const [weightTargetClassId, setWeightTargetClassId] = useState<string>('');
  const [weightItems, setWeightItems] = useState<WeightSummaryItem[]>([]);
  const [savingWeights, setSavingWeights] = useState(false);

  const load = async () => {
    const [kktpRes, weightsRes] = await Promise.all([
      apiFetch<{ kktpList: KktpSetting[]; predicates: PredicateRule[] }>(
        `/api/kktp?academicYearId=${encodeURIComponent(yearId)}&semesterId=${encodeURIComponent(semesterId)}`
      ),
      apiFetch<{ items: WeightSummaryItem[] }>(
        `/api/grading/weights-summary?academicYearId=${encodeURIComponent(yearId)}&semesterId=${encodeURIComponent(semesterId)}`
      ),
    ]);
    const map: Record<string, number> = {};
    for (const k of kktpRes.kktpList) {
      map[`${k.subjectId}:${k.classId}`] = k.kktpValue;
    }
    setKktpMap(map);
    setPredicates(kktpRes.predicates);
    setWeightItems(weightsRes.items || []);
    if (weightsRes.items && weightsRes.items.length > 0) {
      setWeightFormatif(weightsRes.items[0].weightFormatif);
      setWeightSumatif(weightsRes.items[0].weightSumatif);
      setWeightSas(weightsRes.items[0].weightSas);
    }
  };

  useEffect(() => {
    load();
  }, [yearId, semesterId]);

  const weightTotal = Math.round((weightFormatif + weightSumatif + weightSas) * 100) / 100;
  const isWeightValid =
    weightFormatif >= 0 &&
    weightSumatif >= 0 &&
    weightSas >= 0 &&
    Math.abs(weightTotal - 100) < 0.01;

  const handleSaveWeights = async () => {
    if (!isWeightValid) {
      notify('warning', 'Total bobot harus 100%', `Saat ini total bobot adalah ${weightTotal}%.`);
      return;
    }
    setSavingWeights(true);
    try {
      const res = await apiFetch<{ ok: boolean; updatedCount: number }>('/api/grading/weights/bulk', {
        method: 'PUT',
        body: JSON.stringify({
          academicYearId: yearId,
          semesterId,
          classId: weightTargetClassId || undefined,
          weightFormatif,
          weightSumatif,
          weightSas,
        }),
      });
      notify(
        'success',
        `Bobot penilaian disimpan (${weightFormatif}% / ${weightSumatif}% / ${weightSas}%)`,
        `${res.updatedCount} pasangan mapel-kelas diperbarui dan nilai akhir dihitung ulang otomatis.`
      );
      await load();
    } catch (err: any) {
      notify('error', 'Gagal menyimpan bobot penilaian', err.message);
    } finally {
      setSavingWeights(false);
    }
  };

  const handleUpdateSingle = async (subjectId: string, classId: string, val: number) => {
    if (Number.isNaN(val) || val < 0 || val > 100) return;
    setKktpMap((prev) => ({ ...prev, [`${subjectId}:${classId}`]: val }));
    try {
      await apiFetch('/api/kktp', {
        method: 'PUT',
        body: JSON.stringify({ subjectId, classId, semesterId, academicYearId: yearId, kktpValue: val }),
      });
      notify('success', 'KKTP diperbarui', 'Status ketuntasan murid dihitung ulang otomatis.');
    } catch (err: any) {
      notify('error', 'Gagal menyimpan KKTP', err.message);
    }
  };

  const handleBulkApply = async () => {
    const val = Number(bulkValue);
    if (Number.isNaN(val) || val < 0 || val > 100) {
      notify('warning', 'Nilai KKTP harus antara 0–100');
      return;
    }
    try {
      await apiFetch('/api/kktp/bulk', {
        method: 'PUT',
        body: JSON.stringify({ semesterId, academicYearId: yearId, kktpValue: val }),
      });
      notify('success', `KKTP massal diatur ke ${val}`);
      await load();
    } catch (err: any) {
      notify('error', 'Gagal menerapkan KKTP massal', err.message);
    }
  };

  const handleSavePredicates = async () => {
    try {
      await apiFetch('/api/predicates', {
        method: 'PUT',
        body: JSON.stringify({ predicates }),
      });
      notify('success', 'Rentang predikat berhasil disimpan');
      onRefreshBootstrap();
    } catch (err: any) {
      notify('error', 'Gagal menyimpan predikat', err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">
            Pengaturan Sistem Penilaian, Bobot & KKTP
          </h1>
          <p className="text-xs text-slate-500">
            Sesuaikan persentase bobot Formatif, Sumatif, dan SAS, atur KKTP per mata pelajaran dan kelas, serta kelola rentang predikat rapor.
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
        </div>
      </div>

      {/* Pengaturan Persentase Bobot Formatif, Sumatif & SAS */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[#C69214]" />
              Persentase Bobot Penilaian (Formatif, Sumatif & SAS)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Rumus Nilai Akhir = (Rata-rata Formatif × {weightFormatif}%) + (Rata-rata Sumatif × {weightSumatif}%) + (SAS × {weightSas}%). Total bobot wajib 100%.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Cakupan penerapan bobot"
              value={weightTargetClassId}
              onChange={(e) => setWeightTargetClassId(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Terapkan ke Semua Kelas & Mapel</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  Hanya Kelas {c.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleSaveWeights}
              disabled={!isWeightValid || savingWeights}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] disabled:opacity-50 rounded-lg cursor-pointer"
            >
              <Save className="w-3.5 h-3.5 text-[#E6C36A]" />
              {savingWeights ? 'Menyimpan...' : 'Simpan & Hitung Ulang Nilai'}
            </button>
          </div>
        </div>

        {/* Presets */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500 font-medium">Preset Cepat:</span>
          {WEIGHT_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setWeightFormatif(preset.f);
                setWeightSumatif(preset.s);
                setWeightSas(preset.sas);
              }}
              className={`px-2.5 py-1 rounded-md border text-xs transition-colors cursor-pointer ${
                weightFormatif === preset.f &&
                weightSumatif === preset.s &&
                weightSas === preset.sas
                  ? 'bg-[#0B1F3A] text-[#F3D58D] border-[#0B1F3A] font-semibold'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Sliders & Numeric Inputs */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl border border-slate-200 bg-[#FAFBFD] space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-[#0B1F3A]">Bobot Formatif (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={weightFormatif}
                onChange={(e) => setWeightFormatif(Math.max(0, Math.min(100, Number(e.target.value))))}
                className="w-20 px-2.5 py-1 text-right font-mono font-bold text-sm border border-slate-300 rounded-lg bg-white text-[#0B1F3A]"
              />
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={weightFormatif}
              onChange={(e) => setWeightFormatif(Number(e.target.value))}
              className="w-full accent-[#0B1F3A] cursor-pointer"
            />
            <p className="text-[11px] text-slate-500">Tugas harian, kuis, observasi, dan latihan F1–F8.</p>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-[#FAFBFD] space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-[#966B0B]">Bobot Sumatif (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={weightSumatif}
                onChange={(e) => setWeightSumatif(Math.max(0, Math.min(100, Number(e.target.value))))}
                className="w-20 px-2.5 py-1 text-right font-mono font-bold text-sm border border-slate-300 rounded-lg bg-white text-[#966B0B]"
              />
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={weightSumatif}
              onChange={(e) => setWeightSumatif(Number(e.target.value))}
              className="w-full accent-[#C69214] cursor-pointer"
            />
            <p className="text-[11px] text-slate-500">Ulangan lingkup materi & asesmen bab S1–S6.</p>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-[#FAFBFD] space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-emerald-800">Bobot SAS (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={weightSas}
                onChange={(e) => setWeightSas(Math.max(0, Math.min(100, Number(e.target.value))))}
                className="w-20 px-2.5 py-1 text-right font-mono font-bold text-sm border border-slate-300 rounded-lg bg-white text-emerald-800"
              />
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={weightSas}
              onChange={(e) => setWeightSas(Number(e.target.value))}
              className="w-full accent-emerald-700 cursor-pointer"
            />
            <p className="text-[11px] text-slate-500">Sumatif Akhir Semester (ujian akhir semester).</p>
          </div>
        </div>

        {/* Visual Proportion Bar + Total Validation */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-600">Proporsi Nilai Akhir</span>
            <span className={`font-mono font-bold tabular-nums ${isWeightValid ? 'text-emerald-700' : 'text-red-600'}`}>
              Total: {weightTotal}% {isWeightValid ? '· Valid' : '· Harus tepat 100%'}
            </span>
          </div>
          <div className="h-3 w-full rounded-full overflow-hidden bg-slate-100 flex">
            <div
              className="bg-[#0B1F3A] h-full transition-all"
              style={{ width: `${Math.min(100, weightFormatif)}%` }}
              title={`Formatif ${weightFormatif}%`}
            />
            <div
              className="bg-[#C69214] h-full transition-all"
              style={{ width: `${Math.min(100, weightSumatif)}%` }}
              title={`Sumatif ${weightSumatif}%`}
            />
            <div
              className="bg-emerald-600 h-full transition-all"
              style={{ width: `${Math.min(100, weightSas)}%` }}
              title={`SAS ${weightSas}%`}
            />
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#0B1F3A]" /> Formatif {weightFormatif}%
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#C69214]" /> Sumatif {weightSumatif}%
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600" /> SAS {weightSas}%
            </span>
          </div>
        </div>

        {/* Compact Active Weights Overview */}
        {weightItems.length > 0 && (
          <details className="border-t border-slate-100 pt-3 text-xs">
            <summary className="cursor-pointer font-semibold text-[#0B1F3A] hover:text-[#966B0B]">
              Lihat rincian bobot aktif per kelas & mata pelajaran ({weightItems.length} pasangan)
            </summary>
            <div className="mt-3 overflow-x-auto max-h-60 border border-slate-200 rounded-lg">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                  <tr>
                    <th className="py-2 px-3">Kelas</th>
                    <th className="py-2 px-3">Mata Pelajaran</th>
                    <th className="py-2 px-3 text-right">Formatif</th>
                    <th className="py-2 px-3 text-right">Sumatif</th>
                    <th className="py-2 px-3 text-right">SAS</th>
                  </tr>
                </thead>
                <tbody>
                  {weightItems.map((it) => (
                    <tr key={`${it.classId}-${it.subjectId}`} className="border-b border-slate-100">
                      <td className="py-2 px-3 font-bold text-[#0B1F3A]">{it.className}</td>
                      <td className="py-2 px-3 text-slate-800">{it.subjectName}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{it.weightFormatif}%</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{it.weightSumatif}%</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{it.weightSas}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </section>

      {/* Bulk KKTP Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <span className="text-xs font-semibold text-[#0B1F3A]">Terapkan KKTP seragam untuk semua mapel & kelas:</span>
        <input
          type="number"
          min={0}
          max={100}
          value={bulkValue}
          onChange={(e) => setBulkValue(e.target.value)}
          className="w-20 px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
        />
        <button
          type="button"
          onClick={handleBulkApply}
          className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg cursor-pointer"
        >
          Terapkan Semua
        </button>
      </div>

      {/* KKTP Matrix */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-700">
                <th className="py-2.5 px-4 text-left">Mata Pelajaran</th>
                {classes.map((c) => (
                  <th key={c.id} className="py-2.5 px-2 text-center font-mono">
                    {c.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {subjects.map((s) => (
                <tr key={s.id} className="border-b border-slate-100">
                  <td className="py-2.5 px-4 font-medium text-slate-900">{s.name}</td>
                  {classes.map((c) => {
                    const applies = s.classIds.includes(c.id);
                    const val = kktpMap[`${s.id}:${c.id}`] ?? 75;
                    return (
                      <td key={c.id} className="py-2 px-2 text-center">
                        {applies ? (
                          <input
                            type="number"
                            min={0}
                            max={100}
                            defaultValue={val}
                            key={`${s.id}-${c.id}-${val}`}
                            onBlur={(e) => handleUpdateSingle(s.id, c.id, Number(e.target.value))}
                            className="w-16 px-2 py-1 text-center font-mono text-xs border border-slate-300 rounded focus:border-[#0B1F3A]"
                          />
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Editable Predicate Rules */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-[#0B1F3A]">Pengaturan Rentang Predikat Nilai</h2>
            <p className="text-xs text-slate-500">
              Rentang predikat dapat disesuaikan kapan saja oleh administrator.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setPredicates([
                  ...predicates,
                  {
                    id: `pred-${Date.now()}`,
                    label: 'Predikat Baru',
                    minScore: 0,
                    maxScore: 60,
                    sortOrder: predicates.length + 1,
                  },
                ])
              }
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs border border-slate-300 rounded-lg cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Rentang
            </button>
            <button
              type="button"
              onClick={handleSavePredicates}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Simpan Predikat
            </button>
          </div>
        </div>

        <div className="space-y-2.5">
          {predicates.map((p, idx) => (
            <div key={p.id} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
              <input
                type="text"
                value={p.label}
                onChange={(e) => {
                  const next = [...predicates];
                  next[idx] = { ...p, label: e.target.value };
                  setPredicates(next);
                }}
                className="sm:col-span-5 px-3 py-2 text-xs border border-slate-300 rounded-lg"
                placeholder="Nama predikat"
              />
              <div className="sm:col-span-3 flex items-center gap-2 text-xs">
                <span className="text-slate-500">Min:</span>
                <input
                  type="number"
                  step="0.01"
                  value={p.minScore}
                  onChange={(e) => {
                    const next = [...predicates];
                    next[idx] = { ...p, minScore: Number(e.target.value) };
                    setPredicates(next);
                  }}
                  className="w-full px-2.5 py-2 font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-3 flex items-center gap-2 text-xs">
                <span className="text-slate-500">Maks:</span>
                <input
                  type="number"
                  step="0.01"
                  value={p.maxScore}
                  onChange={(e) => {
                    const next = [...predicates];
                    next[idx] = { ...p, maxScore: Number(e.target.value) };
                    setPredicates(next);
                  }}
                  className="w-full px-2.5 py-2 font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-1 text-right">
                <button
                  type="button"
                  onClick={() => setPredicates(predicates.filter((_, i) => i !== idx))}
                  className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ==================== TAHUN PELAJARAN & SEMESTER ====================

export function AcademicPeriodView({
  academicYears,
  semesters,
  focusTab,
  onRefreshBootstrap,
}: {
  academicYears: AcademicYear[];
  semesters: Semester[];
  focusTab: 'years' | 'semesters';
  onRefreshBootstrap: () => void;
}) {
  const { notify } = useToast();
  const [newYearName, setNewYearName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const handleAddYear = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/academic-years', {
        method: 'POST',
        body: JSON.stringify({ name: newYearName, startDate, endDate }),
      });
      setNewYearName('');
      notify('success', 'Tahun pelajaran baru ditambahkan', 'Semester Ganjil & Genap otomatis dibuat.');
      onRefreshBootstrap();
    } catch (err: any) {
      notify('error', 'Gagal menambah tahun pelajaran', err.message);
    }
  };

  const handleActivateYear = async (id: string) => {
    try {
      await apiFetch(`/api/academic-years/${id}/activate`, { method: 'PUT' });
      notify('success', 'Tahun pelajaran aktif diperbarui');
      onRefreshBootstrap();
    } catch (err: any) {
      notify('error', 'Gagal mengaktifkan tahun pelajaran', err.message);
    }
  };

  const handleUpdateSemester = async (sem: Semester, patch: Partial<Semester> & { activate?: boolean }) => {
    try {
      await apiFetch(`/api/semesters/${sem.id}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      notify(
        'success',
        patch.isGradingOpen === false
          ? 'Periode penilaian ditutup'
          : patch.isGradingOpen === true
            ? 'Periode penilaian dibuka'
            : 'Pengaturan semester diperbarui'
      );
      onRefreshBootstrap();
    } catch (err: any) {
      notify('error', 'Gagal memperbarui semester', err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-[#0B1F3A]">
          {focusTab === 'years' ? 'Tahun Pelajaran' : 'Pengaturan Semester & Periode Penilaian'}
        </h1>
        <p className="text-xs text-slate-500">
          Kelola tahun pelajaran aktif, semester Ganjil/Genap, batas waktu penilaian, serta buka atau kunci input nilai. Data tahun sebelumnya tetap tersimpan.
        </p>
      </div>

      {/* Academic Years */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h2 className="text-sm font-bold text-[#0B1F3A]">Daftar Tahun Pelajaran</h2>
        <form onSubmit={handleAddYear} className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-xs text-slate-600 mb-1">Tahun Pelajaran Baru</label>
            <input
              type="text"
              value={newYearName}
              onChange={(e) => setNewYearName(e.target.value)}
              placeholder="Misal: 2026/2027"
              required
              className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Tanggal Mulai</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Tanggal Selesai</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg cursor-pointer"
          >
            Tambah Tahun Pelajaran
          </button>
        </form>

        <div className="divide-y divide-slate-100 border-t border-slate-100">
          {academicYears.map((y) => (
            <div key={y.id} className="py-3 flex items-center justify-between gap-4 text-xs">
              <div>
                <span className="font-mono text-sm font-bold text-[#0B1F3A]">{y.name}</span>
                <span className="ml-3 text-slate-500">
                  {y.startDate || '—'} s/d {y.endDate || '—'}
                </span>
              </div>
              {y.isActive ? (
                <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                  <CheckCircle2 className="w-4 h-4" /> Aktif
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => handleActivateYear(y.id)}
                  className="px-3 py-1.5 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Aktifkan
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Semesters & Lock Control */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100">
          <h2 className="text-sm font-bold text-[#0B1F3A]">Semester & Kontrol Penguncian Penilaian</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                <th className="py-2.5 px-4">Tahun Pelajaran</th>
                <th className="py-2.5 px-4">Semester</th>
                <th className="py-2.5 px-4">Mulai Penilaian</th>
                <th className="py-2.5 px-4">Batas Akhir</th>
                <th className="py-2.5 px-4">Status Penilaian</th>
                <th className="py-2.5 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {semesters.map((s) => {
                const yr = academicYears.find((y) => y.id === s.academicYearId);
                return (
                  <tr key={s.id} className="border-b border-slate-100">
                    <td className="py-3 px-4 font-mono font-semibold text-[#0B1F3A]">{yr?.name}</td>
                    <td className="py-3 px-4 font-semibold">
                      Semester {s.name}{' '}
                      {s.isActive && <span className="text-emerald-700 font-normal">· Aktif</span>}
                    </td>
                    <td className="py-3 px-4">
                      <input
                        type="date"
                        defaultValue={s.gradingStartDate}
                        onBlur={(e) => handleUpdateSemester(s, { gradingStartDate: e.target.value })}
                        className="px-2 py-1 border border-slate-300 rounded text-xs"
                      />
                    </td>
                    <td className="py-3 px-4">
                      <input
                        type="date"
                        defaultValue={s.gradingDeadline}
                        onBlur={(e) => handleUpdateSemester(s, { gradingDeadline: e.target.value })}
                        className="px-2 py-1 border border-slate-300 rounded text-xs"
                      />
                    </td>
                    <td className="py-3 px-4">
                      <span className={s.isGradingOpen ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                        {s.isGradingOpen ? 'TERBUKA' : 'DIKUNCI / TUTUP'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      {!s.isActive && (
                        <button
                          type="button"
                          onClick={() => handleUpdateSemester(s, { activate: true })}
                          className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          Jadikan Aktif
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleUpdateSemester(s, { isGradingOpen: !s.isGradingOpen })}
                        className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                          s.isGradingOpen
                            ? 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                            : 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                        }`}
                      >
                        {s.isGradingOpen ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                        {s.isGradingOpen ? 'Kunci Penilaian' : 'Buka Penilaian'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ==================== PENGATURAN SEKOLAH ====================

export function SchoolSettingsView({
  school,
  onRefreshBootstrap,
}: {
  school: SchoolSettings;
  onRefreshBootstrap: () => void;
}) {
  const { notify } = useToast();
  const [form, setForm] = useState<SchoolSettings>(school);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm(school);
  }, [school]);

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1.5 * 1024 * 1024) {
      notify('warning', 'Ukuran logo terlalu besar', 'Maksimal 1,5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((prev) => ({ ...prev, logoUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/settings/school', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      notify('success', 'Data berhasil disimpan', 'Identitas sekolah diperbarui pada seluruh dashboard dan dokumen.');
      onRefreshBootstrap();
    } catch (err: any) {
      notify('error', 'Data gagal disimpan', err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="text-xl font-bold text-[#0B1F3A]">Pengaturan Identitas & Dokumen Sekolah</h1>
        <p className="text-xs text-slate-500">
          Informasi ini digunakan secara otomatis pada halaman login, dashboard, kop laporan, leger, rapor, dan sertifikat penghargaan.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex items-center gap-5 pb-5 border-b border-slate-100">
          <SchoolLogo src={form.logoUrl} size="xl" />
          <div className="space-y-2">
            <p className="text-sm font-semibold text-[#0B1F3A]">Logo Resmi Sekolah</p>
            <p className="text-xs text-slate-500">Unggah gambar PNG/JPG (maks. 1,5 MB) untuk mengganti logo default.</p>
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              Ganti Logo Sekolah
              <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Nama Aplikasi</label>
            <input
              type="text"
              value={form.appName}
              onChange={(e) => setForm({ ...form, appName: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Nama Sekolah</label>
            <input
              type="text"
              value={form.schoolName}
              onChange={(e) => setForm({ ...form, schoolName: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-600 mb-1">Alamat Lengkap Sekolah</label>
            <input
              type="text"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Lokasi Wilayah</label>
            <input
              type="text"
              value={form.location}
              onChange={(e) => setForm({ ...form, location: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">NPSN</label>
            <input
              type="text"
              value={form.npsn}
              onChange={(e) => setForm({ ...form, npsn: e.target.value })}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Nama Kepala Sekolah</label>
            <input
              type="text"
              value={form.principalName}
              onChange={(e) => setForm({ ...form, principalName: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">NIP Kepala Sekolah</label>
            <input
              type="text"
              value={form.principalNip}
              onChange={(e) => setForm({ ...form, principalNip: e.target.value })}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Kota Penerbitan Dokumen</label>
            <input
              type="text"
              value={form.documentCity}
              onChange={(e) => setForm({ ...form, documentCity: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Tanggal Rapor / Sertifikat</label>
            <input
              type="text"
              value={form.reportDate}
              onChange={(e) => setForm({ ...form, reportDate: e.target.value })}
              placeholder="Misal: 20 Desember 2025"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Menyimpan...' : 'Simpan Pengaturan Sekolah'}
          </button>
        </div>
      </form>
    </div>
  );
}

// ==================== PROFIL & GANTI PASSWORD ====================

export function ProfileView({ user }: { user: AuthUser }) {
  const { notify } = useToast();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const handleChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      notify('error', 'Konfirmasi password tidak cocok');
      return;
    }
    setSaving(true);
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      notify('success', 'Password berhasil diperbarui');
    } catch (err: any) {
      notify('error', 'Gagal mengganti password', err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5 max-w-2xl">
      <h1 className="text-xl font-bold text-[#0B1F3A]">Profil Pengguna & Keamanan Akun</h1>

      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2 text-sm">
        <p><span className="text-slate-500 inline-block w-36">Nama Lengkap</span>: <strong>{user.fullName}</strong></p>
        <p><span className="text-slate-500 inline-block w-36">Username</span>: <span className="font-mono">{user.username}</span></p>
        <p><span className="text-slate-500 inline-block w-36">Peran Utama</span>: <span className="uppercase font-medium">{user.role.replace('_', ' ')}</span></p>
        {user.homeroomClassName && (
          <p><span className="text-slate-500 inline-block w-36">Wali Kelas</span>: <strong>{user.homeroomClassName}</strong></p>
        )}
      </div>

      <form onSubmit={handleChange} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold text-[#0B1F3A]">
          <KeyRound className="w-4 h-4 text-[#C69214]" />
          Ubah Password
        </div>
        <div className="space-y-3">
          <input
            type="password"
            placeholder="Password saat ini"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            required
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <input
            type="password"
            placeholder="Password baru (min. 6 karakter)"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
            minLength={6}
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <input
            type="password"
            placeholder="Konfirmasi password baru"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
            minLength={6}
            className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg cursor-pointer"
        >
          {saving ? 'Menyimpan...' : 'Perbarui Password'}
        </button>
      </form>
    </div>
  );
}
