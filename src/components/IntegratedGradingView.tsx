import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Save,
  Settings2,
  History,
  FileSpreadsheet,
  Upload,
  Printer,
  Plus,
  Trash2,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Eye,
  Edit3,
  BookOpen,
  ClipboardList,
  FileText,
  Download,
  RefreshCw,
} from 'lucide-react';
import {
  AcademicYear,
  ALL_COMPONENT_CODES,
  AssessmentConfig,
  AuthUser,
  CapaianPembelajaran,
  ClassRoom,
  ComponentCode,
  FORMATIF_CODES,
  GradeHistoryItem,
  GradeStatus,
  PredicateRule,
  ReportDescriptionRecord,
  SchoolSettings,
  Semester,
  StudentCpAchievement,
  StudentScoreRow,
  Subject,
  SUMATIF_CODES,
} from '../types/academic';
import { apiFetch } from '../lib/api';
import { calculateStudentGrade, formatScoreId } from '../lib/grading';
import {
  downloadGradebookPdf,
  downloadGradeTemplateXlsx,
  exportGradebookXlsx,
  parseExcelFile,
} from '../lib/exporters';
import { useToast } from './ToastContext';
import { RaporPreviewModal } from './RaporPreviewModal';
import { subscribeRealtime } from '../lib/realtime';

interface IntegratedGradingViewProps {
  user: AuthUser;
  school: SchoolSettings;
  academicYears: AcademicYear[];
  semesters: Semester[];
  classes: ClassRoom[];
  subjects: Subject[];
  initialSection?: 'nilai' | 'cp' | 'deskripsi';
}

interface GradebookPayload {
  config: AssessmentConfig;
  kktp: number;
  predicates: PredicateRule[];
  isGradingOpen: boolean;
  canEdit: boolean;
  rows: StudentScoreRow[];
  cps: CapaianPembelajaran[];
  cpAnalysisByStudent: Record<string, StudentCpAchievement[]>;
  descriptionsByStudent: Record<string, ReportDescriptionRecord>;
  history: GradeHistoryItem[];
}

function statusTextStyle(status: GradeStatus): string {
  switch (status) {
    case 'TUNTAS':
    case 'LENGKAP':
      return 'text-emerald-700 font-semibold';
    case 'BELUM TUNTAS':
      return 'text-red-700 font-semibold';
    case 'BELUM LENGKAP':
      return 'text-amber-700 font-semibold';
    case 'PROSES PENILAIAN':
      return 'text-blue-700 font-medium';
    default:
      return 'text-slate-500';
  }
}

export function IntegratedGradingView({
  user,
  school,
  academicYears,
  semesters,
  classes,
  subjects,
  initialSection = 'nilai',
}: IntegratedGradingViewProps) {
  const { notify } = useToast();

  const [selectedYearId, setSelectedYearId] = useState(school.activeAcademicYearId);
  const [selectedSemesterId, setSelectedSemesterId] = useState(school.activeSemesterId);
  const [activeTab, setActiveTab] = useState<'nilai' | 'cp' | 'deskripsi'>(initialSection);

  useEffect(() => {
    setActiveTab(initialSection);
  }, [initialSection]);

  // Filter semesters for selected year
  const availableSemesters = useMemo(
    () => semesters.filter((s) => s.academicYearId === selectedYearId),
    [semesters, selectedYearId]
  );

  useEffect(() => {
    if (
      availableSemesters.length > 0 &&
      !availableSemesters.some((s) => s.id === selectedSemesterId)
    ) {
      setSelectedSemesterId(availableSemesters[0].id);
    }
  }, [availableSemesters, selectedSemesterId]);

  // Compute accessible classes and subjects based on strict role permissions
  const accessibleClasses = useMemo(() => {
    if (user.role === 'admin' || user.role === 'kepala_sekolah') return classes;
    const allowed = new Set<string>();
    user.assignments
      .filter((a) => a.academicYearId === selectedYearId)
      .forEach((a) => allowed.add(a.classId));
    if (user.homeroomClassId) allowed.add(user.homeroomClassId);
    return classes.filter((c) => allowed.has(c.id));
  }, [user, classes, selectedYearId]);

  const [selectedClassId, setSelectedClassId] = useState<string>('');
  useEffect(() => {
    if (
      accessibleClasses.length > 0 &&
      !accessibleClasses.some((c) => c.id === selectedClassId)
    ) {
      setSelectedClassId(accessibleClasses[0].id);
    }
  }, [accessibleClasses, selectedClassId]);

  const accessibleSubjects = useMemo(() => {
    if (!selectedClassId) return [];
    const classSubjects = subjects.filter((s) => s.classIds.includes(selectedClassId));
    if (user.role === 'admin' || user.role === 'kepala_sekolah') return classSubjects;

    // If homeroom teacher viewing their homeroom class, allow read-only view of all class subjects + edit on taught ones
    const taughtIds = new Set(
      user.assignments
        .filter((a) => a.academicYearId === selectedYearId && a.classId === selectedClassId)
        .map((a) => a.subjectId)
    );
    if (user.homeroomClassId === selectedClassId) return classSubjects;
    return classSubjects.filter((s) => taughtIds.has(s.id));
  }, [user, subjects, selectedClassId, selectedYearId]);

  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  useEffect(() => {
    if (
      accessibleSubjects.length > 0 &&
      !accessibleSubjects.some((s) => s.id === selectedSubjectId)
    ) {
      setSelectedSubjectId(accessibleSubjects[0].id);
    } else if (accessibleSubjects.length === 0) {
      setSelectedSubjectId('');
    }
  }, [accessibleSubjects, selectedSubjectId]);

  // Gradebook state
  const [gradebook, setGradebook] = useState<GradebookPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [pendingChanges, setPendingChanges] = useState<
    Record<string, { studentId: string; componentCode: ComponentCode; score: number | null }>
  >({});
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [showConfigPanel, setShowConfigPanel] = useState(false);
  const [showHistoryDrawer, setShowHistoryDrawer] = useState(false);
  const [configDraft, setConfigDraft] = useState<AssessmentConfig | null>(null);
  const [previewStudentId, setPreviewStudentId] = useState<string | null>(null);

  // CP Editor Form State
  const [cpFormOpen, setCpFormOpen] = useState(false);
  const [editingCpId, setEditingCpId] = useState<string | null>(null);
  const [cpCode, setCpCode] = useState('');
  const [cpElement, setCpElement] = useState('');
  const [cpCompetency, setCpCompetency] = useState('');
  const [cpDescription, setCpDescription] = useState('');
  const [cpIndicator, setCpIndicator] = useState('');
  const [cpMapped, setCpMapped] = useState<ComponentCode[]>([]);

  // Description Editor State
  const [editingDescStudentId, setEditingDescStudentId] = useState<string | null>(null);
  const [descDraftText, setDescDraftText] = useState('');
  const [overwriteConfirmOpen, setOverwriteConfirmOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadGradebook = useCallback(async () => {
    if (!selectedSubjectId || !selectedClassId || !selectedSemesterId || !selectedYearId) {
      setGradebook(null);
      return;
    }
    setLoading(true);
    try {
      const data = await apiFetch<GradebookPayload>(
        `/api/grading/gradebook?subjectId=${encodeURIComponent(selectedSubjectId)}&classId=${encodeURIComponent(selectedClassId)}&semesterId=${encodeURIComponent(selectedSemesterId)}&academicYearId=${encodeURIComponent(selectedYearId)}`
      );
      setGradebook(data);
      setConfigDraft(data.config);
      setPendingChanges({});
      setSaveState('idle');
    } catch (err: any) {
      notify('error', 'Gagal memuat buku nilai', err.message);
      setGradebook(null);
    } finally {
      setLoading(false);
    }
  }, [selectedSubjectId, selectedClassId, selectedSemesterId, selectedYearId, notify]);

  const pendingCountRef = useRef(0);
  useEffect(() => {
    pendingCountRef.current = Object.keys(pendingChanges).length;
  }, [pendingChanges]);

  useEffect(() => {
    loadGradebook();
  }, [loadGradebook]);

  useEffect(() => {
    return subscribeRealtime((msg) => {
      if (msg.actorId && msg.actorId === user.id) return;
      if (pendingCountRef.current > 0) return;

      const sameContext =
        msg.payload?.classId === selectedClassId &&
        (!msg.payload?.subjectId || msg.payload?.subjectId === selectedSubjectId);

      if (
        ((msg.type === 'grades:updated' ||
          msg.type === 'cp:updated' ||
          msg.type === 'descriptions:updated') &&
          sameContext) ||
        (msg.type === 'students:updated' &&
          (!msg.payload?.classId || msg.payload?.classId === selectedClassId)) ||
        msg.type === 'semester:updated'
      ) {
        loadGradebook();
      }
    });
  }, [loadGradebook, selectedClassId, selectedSubjectId, user.id]);

  // Commit pending score changes to backend
  const flushChanges = useCallback(
    async (
      changesMap: Record<
        string,
        { studentId: string; componentCode: ComponentCode; score: number | null }
      >,
      showToast = false
    ) => {
      const list = Object.values(changesMap);
      if (list.length === 0 || !selectedSubjectId || !selectedClassId) return;
      setSaveState('saving');
      try {
        const res = await apiFetch<{ updatedCount: number; gradebook: GradebookPayload }>(
          '/api/grading/scores',
          {
            method: 'POST',
            body: JSON.stringify({
              subjectId: selectedSubjectId,
              classId: selectedClassId,
              semesterId: selectedSemesterId,
              academicYearId: selectedYearId,
              changes: list,
            }),
          }
        );
        setGradebook((prev) =>
          prev
            ? {
                ...res.gradebook,
                canEdit: prev.canEdit,
              }
            : res.gradebook
        );
        setPendingChanges({});
        setSaveState('saved');
        if (showToast) {
          notify('success', 'Perubahan nilai berhasil dilakukan', `${res.updatedCount} nilai tersimpan permanen.`);
        }
      } catch (err: any) {
        setSaveState('error');
        if (err.status === 423) {
          notify('warning', 'Periode penilaian ditutup', err.message);
        } else {
          notify('error', 'Data gagal disimpan', err.message);
        }
      }
    },
    [selectedSubjectId, selectedClassId, selectedSemesterId, selectedYearId, notify]
  );

  // Trigger debounced autosave whenever pendingChanges updates
  useEffect(() => {
    if (Object.keys(pendingChanges).length === 0) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      flushChanges(pendingChanges, false);
    }, 1200);
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [pendingChanges, flushChanges]);

  // Apply local edits optimistically for instant live calculation
  const liveRows = useMemo(() => {
    if (!gradebook) return [];
    return gradebook.rows.map((row) => {
      const mergedScores = { ...row.scores };
      let hasLocal = false;
      for (const code of ALL_COMPONENT_CODES) {
        const key = `${row.studentId}:${code}`;
        if (key in pendingChanges) {
          mergedScores[code] = pendingChanges[key].score;
          hasLocal = true;
        }
      }
      if (!hasLocal) return row;
      const calc = calculateStudentGrade(
        mergedScores,
        gradebook.config,
        gradebook.kktp,
        gradebook.predicates
      );
      return {
        ...row,
        scores: mergedScores,
        avgFormatif: calc.avgFormatif,
        avgSumatif: calc.avgSumatif,
        sasScore: calc.sasScore,
        finalScore: calc.finalScore,
        predicate: calc.predicate,
        status: calc.status,
        missingRequired: calc.missingRequired,
      };
    });
  }, [gradebook, pendingChanges]);

  const ruleMap = useMemo(() => {
    const map = new Map<ComponentCode, AssessmentConfig['components'][number]>();
    if (gradebook) {
      for (const c of gradebook.config.components) map.set(c.code, c);
    }
    return map;
  }, [gradebook]);

  const handleCellChange = (studentId: string, code: ComponentCode, rawVal: string) => {
    if (!gradebook?.canEdit) {
      if (gradebook && !gradebook.isGradingOpen) {
        notify('warning', 'Periode penilaian ditutup', 'Hubungi administrator untuk membuka kembali periode penilaian.');
      }
      return;
    }
    const trimmed = rawVal.trim().replace(',', '.');
    if (trimmed === '') {
      setPendingChanges((prev) => ({
        ...prev,
        [`${studentId}:${code}`]: { studentId, componentCode: code, score: null },
      }));
      return;
    }
    const num = Number(trimmed);
    if (Number.isNaN(num) || num < 0 || num > 100) {
      notify('warning', 'Nilai tidak valid', 'Masukkan nilai angka antara 0 sampai 100.');
      return;
    }
    setPendingChanges((prev) => ({
      ...prev,
      [`${studentId}:${code}`]: { studentId, componentCode: code, score: num },
    }));
  };

  // Multi-cell Excel Paste support directly into grading table!
  const handleCellPaste = (
    e: React.ClipboardEvent<HTMLInputElement>,
    startRowIdx: number,
    startColIdx: number
  ) => {
    if (!gradebook?.canEdit) return;
    const text = e.clipboardData.getData('text');
    if (!text.includes('\t') && !text.includes('\n')) return; // let normal single-cell paste work

    e.preventDefault();
    const lines = text
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .filter((l, i, arr) => !(i === arr.length - 1 && l === ''));

    const batch: Record<string, { studentId: string; componentCode: ComponentCode; score: number | null }> = {};
    let invalidCount = 0;

    lines.forEach((line, rOffset) => {
      const targetRow = liveRows[startRowIdx + rOffset];
      if (!targetRow) return;
      const cols = line.split('\t');
      cols.forEach((cellText, cOffset) => {
        const compCode = ALL_COMPONENT_CODES[startColIdx + cOffset];
        if (!compCode) return;
        const rule = ruleMap.get(compCode);
        if (rule && !rule.enabled) return;

        const cleaned = cellText.trim().replace(',', '.');
        if (cleaned === '') {
          batch[`${targetRow.studentId}:${compCode}`] = {
            studentId: targetRow.studentId,
            componentCode: compCode,
            score: null,
          };
          return;
        }
        const n = Number(cleaned);
        if (Number.isNaN(n) || n < 0 || n > 100) {
          invalidCount++;
          return;
        }
        batch[`${targetRow.studentId}:${compCode}`] = {
          studentId: targetRow.studentId,
          componentCode: compCode,
          score: n,
        };
      });
    });

    const pastedCount = Object.keys(batch).length;
    if (pastedCount > 0) {
      setPendingChanges((prev) => ({ ...prev, ...batch }));
      notify(
        invalidCount > 0 ? 'warning' : 'success',
        `${pastedCount} nilai berhasil ditempel dari Excel`,
        invalidCount > 0 ? `${invalidCount} sel diabaikan karena di luar rentang 0–100.` : 'Menyimpan perubahan otomatis...'
      );
    }
  };

  // Keyboard navigation (Enter moves down, Arrow keys move grid)
  const handleCellKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    rowIdx: number,
    colIdx: number
  ) => {
    let nextRow = rowIdx;
    let nextCol = colIdx;
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      nextRow = Math.min(liveRows.length - 1, rowIdx + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      nextRow = Math.max(0, rowIdx - 1);
    } else if (e.key === 'ArrowRight' && e.currentTarget.selectionStart === e.currentTarget.value.length) {
      nextCol = Math.min(ALL_COMPONENT_CODES.length - 1, colIdx + 1);
    } else if (e.key === 'ArrowLeft' && e.currentTarget.selectionStart === 0) {
      nextCol = Math.max(0, colIdx - 1);
    } else {
      return;
    }
    const target = document.getElementById(`cell-${nextRow}-${nextCol}`) as HTMLInputElement | null;
    if (target && !target.disabled) {
      target.focus();
      target.select();
    }
  };

  // Save Component & Weight Configuration
  const handleSaveConfig = async () => {
    if (!configDraft) return;
    const totalWeight =
      Number(configDraft.weightFormatif) +
      Number(configDraft.weightSumatif) +
      Number(configDraft.weightSas);
    if (Math.abs(totalWeight - 100) > 0.01) {
      notify('error', 'Total bobot harus 100%', `Total bobot saat ini ${totalWeight}%.`);
      return;
    }
    try {
      const res = await apiFetch<{ gradebook: GradebookPayload }>('/api/grading/config', {
        method: 'PUT',
        body: JSON.stringify({
          subjectId: selectedSubjectId,
          classId: selectedClassId,
          semesterId: selectedSemesterId,
          academicYearId: selectedYearId,
          weightFormatif: Number(configDraft.weightFormatif),
          weightSumatif: Number(configDraft.weightSumatif),
          weightSas: Number(configDraft.weightSas),
          components: configDraft.components,
        }),
      });
      setGradebook((prev) => (prev ? { ...res.gradebook, canEdit: prev.canEdit } : res.gradebook));
      setConfigDraft(res.gradebook.config);
      setShowConfigPanel(false);
      notify('success', 'Data berhasil disimpan', 'Pengaturan komponen dan bobot penilaian diperbarui.');
    } catch (err: any) {
      notify('error', 'Data gagal disimpan', err.message);
    }
  };

  // Import Grades from Excel Template
  const handleImportGradesExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !gradebook) return;
    try {
      const parsed = await parseExcelFile(file);
      const byId = new Map(gradebook.rows.map((r) => [r.studentId, r]));
      const byName = new Map(gradebook.rows.map((r) => [r.studentName.toLowerCase().trim(), r]));
      const changes: Record<string, { studentId: string; componentCode: ComponentCode; score: number | null }> = {};

      for (const row of parsed) {
        const student =
          byId.get(String(row.ID_MURID || '').trim()) ||
          byName.get(String(row.NAMA_MURID || row['Nama Murid'] || '').toLowerCase().trim());
        if (!student) continue;

        for (const code of ALL_COMPONENT_CODES) {
          if (row[code] === undefined || row[code] === '') continue;
          const n = Number(String(row[code]).replace(',', '.'));
          if (!Number.isNaN(n) && n >= 0 && n <= 100) {
            changes[`${student.studentId}:${code}`] = {
              studentId: student.studentId,
              componentCode: code,
              score: n,
            };
          }
        }
      }
      if (Object.keys(changes).length === 0) {
        notify('warning', 'Tidak ada nilai valid ditemukan', 'Pastikan menggunakan format kolom template Excel.');
        return;
      }
      await flushChanges(changes, true);
    } catch (err: any) {
      notify('error', 'Gagal membaca file Excel', err.message);
    }
  };

  // CP CRUD & Mapping
  const openNewCpForm = () => {
    const nextNum = (gradebook?.cps.length || 0) + 1;
    setEditingCpId(null);
    setCpCode(`CP ${nextNum}`);
    setCpElement('');
    setCpCompetency('');
    setCpDescription('');
    setCpIndicator('');
    setCpMapped([]);
    setCpFormOpen(true);
  };

  const openEditCpForm = (cp: CapaianPembelajaran) => {
    setEditingCpId(cp.id);
    setCpCode(cp.code);
    setCpElement(cp.element);
    setCpCompetency(cp.competency);
    setCpDescription(cp.description);
    setCpIndicator(cp.indicator);
    setCpMapped(cp.mappedComponents);
    setCpFormOpen(true);
  };

  const handleSaveCp = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingCpId) {
        await apiFetch(`/api/cp/${editingCpId}`, {
          method: 'PUT',
          body: JSON.stringify({
            code: cpCode,
            element: cpElement,
            competency: cpCompetency,
            description: cpDescription,
            indicator: cpIndicator,
            mappedComponents: cpMapped,
          }),
        });
      } else {
        await apiFetch('/api/cp', {
          method: 'POST',
          body: JSON.stringify({
            subjectId: selectedSubjectId,
            classId: selectedClassId,
            semesterId: selectedSemesterId,
            academicYearId: selectedYearId,
            code: cpCode,
            element: cpElement,
            competency: cpCompetency,
            description: cpDescription,
            indicator: cpIndicator,
            mappedComponents: cpMapped,
          }),
        });
      }
      setCpFormOpen(false);
      notify('success', 'Data berhasil disimpan', 'Capaian Pembelajaran dan pemetaan asesmen diperbarui.');
      await loadGradebook();
    } catch (err: any) {
      notify('error', 'Data gagal disimpan', err.message);
    }
  };

  const handleToggleCpMapping = async (cp: CapaianPembelajaran, code: ComponentCode) => {
    if (!gradebook?.canEdit) return;
    const exists = cp.mappedComponents.includes(code);
    const next = exists
      ? cp.mappedComponents.filter((c) => c !== code)
      : [...cp.mappedComponents, code];
    try {
      await apiFetch(`/api/cp/${cp.id}`, {
        method: 'PUT',
        body: JSON.stringify({ mappedComponents: next }),
      });
      await loadGradebook();
    } catch (err: any) {
      notify('error', 'Gagal memperbarui pemetaan CP', err.message);
    }
  };

  const handleDeleteCp = async (cpId: string) => {
    try {
      await apiFetch(`/api/cp/${cpId}`, { method: 'DELETE' });
      notify('success', 'CP berhasil dihapus');
      await loadGradebook();
    } catch (err: any) {
      notify('error', 'Gagal menghapus CP', err.message);
    }
  };

  // Report Descriptions
  const handleGenerateDescriptions = async (studentId?: string, forceOverwrite = false) => {
    try {
      const res = await apiFetch<{
        generatedCount: number;
        skippedEdited: number;
        gradebook: GradebookPayload;
      }>('/api/descriptions/generate', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: selectedSubjectId,
          classId: selectedClassId,
          semesterId: selectedSemesterId,
          academicYearId: selectedYearId,
          studentId: studentId || null,
          forceOverwriteEdited: forceOverwrite,
        }),
      });
      setGradebook((prev) => (prev ? { ...res.gradebook, canEdit: prev.canEdit } : res.gradebook));
      if (res.skippedEdited > 0 && !forceOverwrite) {
        setOverwriteConfirmOpen(true);
        notify(
          'warning',
          `${res.generatedCount} deskripsi diperbarui`,
          `${res.skippedEdited} deskripsi yang sudah diedit guru tidak ditimpa tanpa konfirmasi.`
        );
      } else {
        notify('success', 'Deskripsi rapor berhasil digenerate', `${res.generatedCount} deskripsi diperbarui berdasarkan ketercapaian CP.`);
      }
    } catch (err: any) {
      notify('error', 'Gagal menghasilkan deskripsi', err.message);
    }
  };

  const handleSaveDescription = async (studentId: string, text: string, approve: boolean) => {
    try {
      const res = await apiFetch<{ gradebook: GradebookPayload }>('/api/descriptions', {
        method: 'PUT',
        body: JSON.stringify({
          studentId,
          subjectId: selectedSubjectId,
          classId: selectedClassId,
          semesterId: selectedSemesterId,
          academicYearId: selectedYearId,
          finalText: text,
          approve,
        }),
      });
      setGradebook((prev) => (prev ? { ...res.gradebook, canEdit: prev.canEdit } : res.gradebook));
      setEditingDescStudentId(null);
      notify(
        'success',
        approve ? 'Deskripsi rapor disetujui' : 'Data berhasil disimpan',
        approve ? 'Deskripsi siap ditampilkan pada pencetakan rapor resmi.' : 'Perubahan deskripsi tersimpan.'
      );
    } catch (err: any) {
      notify('error', 'Data gagal disimpan', err.message);
    }
  };

  const selectedClassObj = classes.find((c) => c.id === selectedClassId);
  const selectedSubjectObj = subjects.find((s) => s.id === selectedSubjectId);
  const selectedSemesterObj = semesters.find((s) => s.id === selectedSemesterId);
  const selectedYearObj = academicYears.find((y) => y.id === selectedYearId);

  // Summary metrics
  const incompleteCount = liveRows.filter((r) => r.finalScore === null).length;
  const completeCount = liveRows.length - incompleteCount;
  const tuntasCount = liveRows.filter((r) => r.status === 'TUNTAS').length;
  const pendingCount = Object.keys(pendingChanges).length;

  return (
    <div className="space-y-5">
      {/* Unified Header & Context Selectors */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h1 className="text-xl font-bold text-[#0B1F3A]">
              Input dan Pengelolaan Nilai Terpadu
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Formatif (F1–F8), Sumatif (S1–S6), SAS, Nilai Akhir, Capaian Pembelajaran, dan Deskripsi Rapor dalam satu halaman kerja.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {gradebook && (
              <>
                <span className="text-slate-600">
                  KKTP: <strong className="font-mono text-[#0B1F3A]">{gradebook.kktp}</strong>
                </span>
                <span className="text-slate-300">·</span>
                <span className="text-slate-600">
                  Bobot:{' '}
                  <strong className="font-mono text-[#0B1F3A]">
                    {gradebook.config.weightFormatif}% F / {gradebook.config.weightSumatif}% S / {gradebook.config.weightSas}% SAS
                  </strong>
                </span>
                <span className="text-slate-300">·</span>
                <span className={gradebook.isGradingOpen ? 'text-emerald-700 font-medium' : 'text-red-700 font-semibold'}>
                  {gradebook.isGradingOpen ? 'Periode Penilaian Terbuka' : 'Periode Penilaian Ditutup'}
                </span>
              </>
            )}
          </div>
        </div>

        {/* 4 Required Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 pt-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">1. Tahun Pelajaran</label>
            <select
              value={selectedYearId}
              onChange={(e) => setSelectedYearId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#0B1F3A]"
            >
              {academicYears.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name} {y.isActive ? '(Aktif)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">2. Semester</label>
            <select
              value={selectedSemesterId}
              onChange={(e) => setSelectedSemesterId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#0B1F3A]"
            >
              {availableSemesters.map((s) => (
                <option key={s.id} value={s.id}>
                  Semester {s.name} {s.isActive ? '(Aktif)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">3. Kelas</label>
            <select
              value={selectedClassId}
              onChange={(e) => setSelectedClassId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#0B1F3A]"
            >
              {accessibleClasses.length === 0 && <option value="">Belum ada kelas ditugaskan</option>}
              {accessibleClasses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.studentCount ?? 0} murid)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">4. Mata Pelajaran</label>
            <select
              value={selectedSubjectId}
              onChange={(e) => setSelectedSubjectId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#0B1F3A]"
            >
              {accessibleSubjects.length === 0 && (
                <option value="">Belum ada mapel ditugaskan</option>
              )}
              {accessibleSubjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Period Locked or Read-Only Notice */}
      {gradebook && !gradebook.canEdit && (
        <div className="flex items-center gap-3 px-4 py-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
          <Lock className="w-4 h-4 text-amber-700 shrink-0" />
          <span>
            {!gradebook.isGradingOpen
              ? 'Periode penilaian pada semester ini sedang ditutup oleh Administrator. Data ditampilkan dalam mode baca.'
              : 'Anda melihat mata pelajaran ini dalam mode baca saja sesuai hak akses peran Anda.'}
          </span>
        </div>
      )}

      {/* Segmented Navigation Tabs WITHIN the single unified grading page */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/75 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setActiveTab('nilai')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'nilai'
                ? 'bg-[#0B1F3A] text-white shadow-sm'
                : 'text-slate-700 hover:text-slate-950'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            Tabel Penilaian (F · S · SAS)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('cp')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'cp'
                ? 'bg-[#0B1F3A] text-white shadow-sm'
                : 'text-slate-700 hover:text-slate-950'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Capaian Pembelajaran & Pemetaan ({gradebook?.cps.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('deskripsi')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'deskripsi'
                ? 'bg-[#0B1F3A] text-white shadow-sm'
                : 'text-slate-700 hover:text-slate-950'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            Deskripsi Rapor Otomatis
          </button>
        </div>

        {/* Contextual Action Controls */}
        {gradebook && (
          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'nilai' && (
              <>
                <span className="text-xs text-slate-500 mr-1">
                  {saveState === 'saving'
                    ? 'Menyimpan...'
                    : pendingCount > 0
                      ? `${pendingCount} perubahan tertunda`
                      : saveState === 'saved'
                        ? 'Semua tersimpan'
                        : ''}
                </span>
                {gradebook.canEdit && (
                  <>
                    <button
                      type="button"
                      onClick={() => flushChanges(pendingChanges, true)}
                      disabled={pendingCount === 0 && saveState !== 'error'}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#0B1F3A] hover:bg-[#132C4E] disabled:opacity-50 text-white rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <Save className="w-3.5 h-3.5" />
                      Simpan Semua
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowConfigPanel((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <Settings2 className="w-3.5 h-3.5" />
                      Komponen & Bobot
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Impor Excel
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={handleImportGradesExcel}
                      className="hidden"
                    />
                  </>
                )}
                <button
                  type="button"
                  onClick={() =>
                    downloadGradeTemplateXlsx(
                      liveRows,
                      selectedSubjectObj?.name || 'Mapel',
                      selectedClassObj?.name || 'Kelas'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Template
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportGradebookXlsx(
                      liveRows,
                      selectedSubjectObj?.name || 'Mapel',
                      selectedClassObj?.name || 'Kelas',
                      selectedSemesterObj?.name || '',
                      selectedYearObj?.name || ''
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Excel
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadGradebookPdf(
                      school,
                      {
                        subjectName: selectedSubjectObj?.name || '',
                        className: selectedClassObj?.name || '',
                        semesterName: selectedSemesterObj?.name || '',
                        yearName: selectedYearObj?.name || '',
                        teacherName: user.fullName,
                        kktp: gradebook.kktp,
                      },
                      liveRows
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Cetak PDF
                </button>
                <button
                  type="button"
                  onClick={() => setShowHistoryDrawer((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <History className="w-3.5 h-3.5" />
                  Riwayat ({gradebook.history.length})
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Inline Collapsible Component & Weight Configuration Panel */}
      {showConfigPanel && configDraft && gradebook && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-bold text-[#0B1F3A]">Pengaturan Komponen & Bobot Penilaian</h3>
              <p className="text-xs text-slate-500">
                Nonaktifkan komponen yang tidak digunakan agar tidak dihitung sebagai nilai nol. Tandai komponen wajib untuk syarat kelengkapan nilai akhir.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowConfigPanel(false)}
                className="px-3 py-1.5 text-xs text-slate-600 border border-slate-300 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveConfig}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg cursor-pointer"
              >
                Simpan Pengaturan
              </button>
            </div>
          </div>

          {/* Quick Weight Presets */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-500 font-medium">Preset Bobot:</span>
            {[
              { label: '40 / 40 / 20', f: 40, s: 40, sas: 20 },
              { label: '30 / 40 / 30', f: 30, s: 40, sas: 30 },
              { label: '50 / 30 / 20', f: 50, s: 30, sas: 20 },
              { label: '35 / 35 / 30', f: 35, s: 35, sas: 30 },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() =>
                  setConfigDraft({
                    ...configDraft,
                    weightFormatif: p.f,
                    weightSumatif: p.s,
                    weightSas: p.sas,
                  })
                }
                className={`px-2.5 py-1 rounded-md border font-mono text-[11px] cursor-pointer ${
                  configDraft.weightFormatif === p.f &&
                  configDraft.weightSumatif === p.s &&
                  configDraft.weightSas === p.sas
                    ? 'bg-[#0B1F3A] text-[#F3D58D] border-[#0B1F3A] font-semibold'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Weights (Editable by Admin & Assigned Teacher) */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Bobot Formatif (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={configDraft.weightFormatif}
                onChange={(e) =>
                  setConfigDraft({ ...configDraft, weightFormatif: Math.max(0, Math.min(100, Number(e.target.value))) })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Bobot Sumatif (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={configDraft.weightSumatif}
                onChange={(e) =>
                  setConfigDraft({ ...configDraft, weightSumatif: Math.max(0, Math.min(100, Number(e.target.value))) })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Bobot SAS (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={configDraft.weightSas}
                onChange={(e) =>
                  setConfigDraft({ ...configDraft, weightSas: Math.max(0, Math.min(100, Number(e.target.value))) })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div className="text-xs pb-2">
              Total Bobot:{' '}
              <strong
                className={`font-mono ${
                  Math.abs(
                    configDraft.weightFormatif +
                      configDraft.weightSumatif +
                      configDraft.weightSas -
                      100
                  ) < 0.01
                    ? 'text-emerald-700'
                    : 'text-red-600'
                }`}
              >
                {configDraft.weightFormatif + configDraft.weightSumatif + configDraft.weightSas}%
              </strong>
              <p className="text-[11px] text-slate-400 mt-0.5">Nilai akhir dihitung ulang otomatis</p>
            </div>
          </div>

          <div className="h-2.5 w-full rounded-full overflow-hidden bg-slate-100 flex">
            <div
              className="bg-[#0B1F3A] h-full transition-all"
              style={{ width: `${Math.min(100, configDraft.weightFormatif)}%` }}
            />
            <div
              className="bg-[#C69214] h-full transition-all"
              style={{ width: `${Math.min(100, configDraft.weightSumatif)}%` }}
            />
            <div
              className="bg-emerald-600 h-full transition-all"
              style={{ width: `${Math.min(100, configDraft.weightSas)}%` }}
            />
          </div>

          {/* Per-Component Enabled / Required Grid */}
          <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-8 gap-2.5">
            {configDraft.components.map((comp, idx) => (
              <div
                key={comp.code}
                className={`p-2.5 rounded-lg border text-xs ${
                  comp.enabled
                    ? 'bg-white border-slate-200'
                    : 'bg-slate-100 border-slate-200 opacity-65'
                }`}
              >
                <div className="font-mono font-bold text-[#0B1F3A] mb-2">{comp.code}</div>
                <label className="flex items-center gap-1.5 text-slate-700 cursor-pointer mb-1">
                  <input
                    type="checkbox"
                    checked={comp.enabled}
                    onChange={(e) => {
                      const next = [...configDraft.components];
                      next[idx] = {
                        ...comp,
                        enabled: e.target.checked,
                        required: e.target.checked ? comp.required : false,
                      };
                      setConfigDraft({ ...configDraft, components: next });
                    }}
                  />
                  Aktif
                </label>
                <label className="flex items-center gap-1.5 text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!comp.enabled}
                    checked={comp.required}
                    onChange={(e) => {
                      const next = [...configDraft.components];
                      next[idx] = { ...comp, required: e.target.checked };
                      setConfigDraft({ ...configDraft, components: next });
                    }}
                  />
                  Wajib
                </label>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Loading / Empty Guard */}
      {loading && (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
          Memuat data penilaian terpadu...
        </div>
      )}

      {!loading && (!selectedClassId || !selectedSubjectId) && (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <p className="text-sm font-semibold text-[#0B1F3A]">
            Belum ada kelas atau mata pelajaran yang tersedia
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Pastikan mata pelajaran telah dipetakan ke kelas dan ditugaskan kepada guru melalui menu Pembagian Tugas Guru.
          </p>
        </div>
      )}

      {/* ==================== TAB 1: INTEGRATED GRADING TABLE ==================== */}
      {!loading && gradebook && activeTab === 'nilai' && (
        <div className="space-y-4">
          {/* Quick Inline Summary Bar (clean unboxed text metadata) */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                Jumlah Murid: <strong className="font-mono text-slate-900">{liveRows.length}</strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Nilai Lengkap: <strong className="font-mono text-emerald-700">{completeCount}</strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Belum Lengkap: <strong className="font-mono text-amber-700">{incompleteCount}</strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Tuntas: <strong className="font-mono text-[#0B1F3A]">{tuntasCount}</strong>
              </span>
            </div>
            <span className="text-slate-500">
              Tips: Klik sel untuk isi nilai (0–100), gunakan Tab / Enter, atau salin-tempel langsung dari Excel.
            </span>
          </div>

          {liveRows.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
              <p className="text-sm font-semibold text-[#0B1F3A]">
                Belum ada data murid pada kelas {selectedClassObj?.name}
              </p>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                Data murid resmi belum dimasukkan. Administrator dapat menambahkan murid secara manual atau mengimpor dari Excel melalui menu Data Murid.
              </p>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    {/* Multi-level Group Header Row 1 */}
                    <tr className="bg-[#0B1F3A] text-white">
                      <th
                        rowSpan={2}
                        className="border border-slate-700 px-2.5 py-2 text-center w-10 sticky left-0 bg-[#0B1F3A] z-20"
                      >
                        No
                      </th>
                      <th
                        rowSpan={2}
                        className="border border-slate-700 px-3 py-2 text-left min-w-[190px] sticky left-10 bg-[#0B1F3A] z-20"
                      >
                        Nama Murid
                      </th>
                      <th
                        colSpan={8}
                        className="border border-slate-700 px-2 py-1.5 text-center font-semibold tracking-wide bg-[#132C4E]"
                      >
                        FORMATIF ({gradebook.config.weightFormatif}%)
                      </th>
                      <th
                        colSpan={6}
                        className="border border-slate-700 px-2 py-1.5 text-center font-semibold tracking-wide bg-[#1D3E6B]"
                      >
                        SUMATIF ({gradebook.config.weightSumatif}%)
                      </th>
                      <th className="border border-slate-700 px-2 py-1.5 text-center font-semibold bg-[#966B0B]">
                        SAS ({gradebook.config.weightSas}%)
                      </th>
                      <th
                        colSpan={5}
                        className="border border-slate-700 px-2 py-1.5 text-center font-semibold bg-[#071426] text-[#E6C36A]"
                      >
                        HASIL AKHIR
                      </th>
                    </tr>
                    {/* Row 2 Sub-headers */}
                    <tr className="bg-slate-100 text-slate-800 font-semibold">
                      {ALL_COMPONENT_CODES.map((code) => {
                        const rule = ruleMap.get(code);
                        const disabled = rule && !rule.enabled;
                        const required = rule?.enabled && rule?.required;
                        return (
                          <th
                            key={code}
                            title={
                              disabled
                                ? `${code} dinonaktifkan`
                                : required
                                  ? `${code} (Komponen Wajib)`
                                  : `${code} (Opsional)`
                            }
                            className={`border border-slate-200 px-1 py-1.5 text-center font-mono w-14 ${
                              disabled ? 'bg-slate-200 text-slate-400 line-through' : ''
                            }`}
                          >
                            {code}
                            {required && <span className="text-[#C69214] ml-0.5">*</span>}
                          </th>
                        );
                      })}
                      <th className="border border-slate-200 px-2 py-1.5 text-center bg-slate-50 whitespace-nowrap">
                        Rata-rata F
                      </th>
                      <th className="border border-slate-200 px-2 py-1.5 text-center bg-slate-50 whitespace-nowrap">
                        Rata-rata S
                      </th>
                      <th className="border border-slate-200 px-2 py-1.5 text-center bg-[#FDF9EF] text-[#0B1F3A] whitespace-nowrap">
                        Nilai Akhir
                      </th>
                      <th className="border border-slate-200 px-2 py-1.5 text-center bg-slate-50 whitespace-nowrap">
                        Predikat
                      </th>
                      <th className="border border-slate-200 px-2.5 py-1.5 text-center bg-slate-50 whitespace-nowrap">
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {liveRows.map((row, rIdx) => (
                      <tr
                        key={row.studentId}
                        className="hover:bg-slate-50/90 transition-colors border-b border-slate-100"
                      >
                        <td className="border-r border-slate-200 px-2 py-1.5 text-center font-mono text-slate-500 sticky left-0 bg-white z-10">
                          {rIdx + 1}
                        </td>
                        <td className="border-r border-slate-200 px-3 py-1.5 font-medium text-slate-900 sticky left-10 bg-white z-10 whitespace-nowrap">
                          <div>{row.studentName}</div>
                          {row.nis && (
                            <div className="text-[11px] font-mono text-slate-400">{row.nis}</div>
                          )}
                        </td>

                        {ALL_COMPONENT_CODES.map((code, cIdx) => {
                          const rule = ruleMap.get(code);
                          const disabled = rule && !rule.enabled;
                          const val = row.scores[code];
                          const isMissingReq =
                            rule?.enabled && rule?.required && (val === null || val === undefined);
                          const isDirty = `${row.studentId}:${code}` in pendingChanges;

                          return (
                            <td
                              key={code}
                              className={`border-r border-slate-200 p-0 text-center ${
                                disabled
                                  ? 'bg-slate-100'
                                  : isDirty
                                    ? 'bg-[#FDF9EF]'
                                    : isMissingReq && row.status !== 'BELUM DIINPUT'
                                      ? 'bg-amber-50/60'
                                      : ''
                              }`}
                            >
                              {disabled ? (
                                <span className="block py-2 text-slate-300 select-none">—</span>
                              ) : (
                                <input
                                  id={`cell-${rIdx}-${cIdx}`}
                                  type="text"
                                  inputMode="decimal"
                                  disabled={!gradebook.canEdit}
                                  value={val === null || val === undefined ? '' : String(val)}
                                  onChange={(e) =>
                                    handleCellChange(row.studentId, code, e.target.value)
                                  }
                                  onPaste={(e) => handleCellPaste(e, rIdx, cIdx)}
                                  onKeyDown={(e) => handleCellKeyDown(e, rIdx, cIdx)}
                                  placeholder="—"
                                  className="w-14 h-9 text-center font-mono tabular-nums text-xs bg-transparent text-slate-900 focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-[#0B1F3A] disabled:text-slate-600"
                                />
                              )}
                            </td>
                          );
                        })}

                        <td className="border-r border-slate-200 px-2 py-1.5 text-right font-mono tabular-nums text-slate-700 bg-slate-50/50">
                          {formatScoreId(row.avgFormatif)}
                        </td>
                        <td className="border-r border-slate-200 px-2 py-1.5 text-right font-mono tabular-nums text-slate-700 bg-slate-50/50">
                          {formatScoreId(row.avgSumatif)}
                        </td>
                        <td className="border-r border-slate-200 px-2 py-1.5 text-right font-mono font-bold tabular-nums text-[#0B1F3A] bg-[#FDF9EF]">
                          {formatScoreId(row.finalScore)}
                        </td>
                        <td className="border-r border-slate-200 px-2 py-1.5 text-center text-slate-700 whitespace-nowrap">
                          {row.predicate}
                        </td>
                        <td className="px-2.5 py-1.5 text-center whitespace-nowrap">
                          <span className={statusTextStyle(row.status)}>{row.status}</span>
                          {row.missingRequired.length > 0 && row.status !== 'BELUM DIINPUT' && (
                            <div className="text-[10px] text-amber-700 font-mono">
                              Kosong: {row.missingRequired.join(', ')}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Inline Grade History Drawer */}
          {showHistoryDrawer && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-[#0B1F3A]">Riwayat Perubahan Nilai</h3>
                <button
                  type="button"
                  onClick={() => setShowHistoryDrawer(false)}
                  className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Tutup
                </button>
              </div>
              {gradebook.history.length === 0 ? (
                <p className="text-xs text-slate-500">Belum ada riwayat perubahan nilai pada kelas dan mata pelajaran ini.</p>
              ) : (
                <div className="overflow-x-auto max-h-64">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 text-left">
                        <th className="py-2 pr-3">Waktu</th>
                        <th className="py-2 pr-3">Nama Murid</th>
                        <th className="py-2 pr-3">Komponen</th>
                        <th className="py-2 pr-3 text-right">Sebelum</th>
                        <th className="py-2 pr-3 text-right">Sesudah</th>
                        <th className="py-2">Diubah Oleh</th>
                      </tr>
                    </thead>
                    <tbody>
                      {gradebook.history.map((h) => (
                        <tr key={h.id} className="border-b border-slate-100">
                          <td className="py-2 pr-3 font-mono text-slate-500">
                            {new Date(h.changedAt).toLocaleString('id-ID')}
                          </td>
                          <td className="py-2 pr-3 font-medium text-slate-900">{h.studentName}</td>
                          <td className="py-2 pr-3 font-mono">{h.componentCode}</td>
                          <td className="py-2 pr-3 text-right font-mono text-slate-500">
                            {h.oldValue ?? '—'}
                          </td>
                          <td className="py-2 pr-3 text-right font-mono font-semibold text-[#0B1F3A]">
                            {h.newValue ?? '—'}
                          </td>
                          <td className="py-2 text-slate-600">{h.changedByName}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: CAPAIAN PEMBELAJARAN & PEMETAAN ASESMEN ==================== */}
      {!loading && gradebook && activeTab === 'cp' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <h2 className="text-base font-bold text-[#0B1F3A]">
                  Capaian Pembelajaran (CP) & Pemetaan Asesmen
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Hubungkan setiap CP dengan komponen Formatif, Sumatif, atau SAS yang benar-benar mengukurnya.
                </p>
              </div>
              {gradebook.canEdit && (
                <button
                  type="button"
                  onClick={openNewCpForm}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg cursor-pointer self-start"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah CP Baru
                </button>
              )}
            </div>

            {cpFormOpen && (
              <form
                onSubmit={handleSaveCp}
                className="my-4 p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3.5"
              >
                <h3 className="text-sm font-bold text-[#0B1F3A]">
                  {editingCpId ? 'Edit Capaian Pembelajaran' : 'Tambah Capaian Pembelajaran'}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Kode CP *</label>
                    <input
                      type="text"
                      value={cpCode}
                      onChange={(e) => setCpCode(e.target.value)}
                      placeholder="Misal: CP 1"
                      required
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Elemen</label>
                    <input
                      type="text"
                      value={cpElement}
                      onChange={(e) => setCpElement(e.target.value)}
                      placeholder="Misal: Pemahaman Konsep"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Materi / Kompetensi *
                    </label>
                    <input
                      type="text"
                      value={cpCompetency}
                      onChange={(e) => setCpCompetency(e.target.value)}
                      placeholder="Misal: Struktur dan Fungsi Sel"
                      required
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Deskripsi CP * (gunakan subjek &ldquo;Murid&rdquo;)
                  </label>
                  <textarea
                    rows={2}
                    value={cpDescription}
                    onChange={(e) => setCpDescription(e.target.value)}
                    placeholder="Contoh: Murid mampu memahami struktur dan fungsi sel serta keterkaitannya dengan proses kehidupan."
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Indikator Ketercapaian
                  </label>
                  <input
                    type="text"
                    value={cpIndicator}
                    onChange={(e) => setCpIndicator(e.target.value)}
                    placeholder="Kriteria bukti ketercapaian CP"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">
                    Pemetaan Komponen Asesmen yang Mengukur CP Ini:
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {ALL_COMPONENT_CODES.map((code) => {
                      const disabled = ruleMap.get(code)?.enabled === false;
                      const checked = cpMapped.includes(code);
                      return (
                        <label
                          key={code}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs font-mono cursor-pointer ${
                            disabled
                              ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                              : checked
                                ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                                : 'bg-white text-slate-700 border-slate-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={disabled}
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) setCpMapped([...cpMapped, code]);
                              else setCpMapped(cpMapped.filter((c) => c !== code));
                            }}
                            className="sr-only"
                          />
                          {code}
                        </label>
                      );
                    })}
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setCpFormOpen(false)}
                    className="px-3.5 py-1.5 text-xs text-slate-600 border border-slate-300 rounded-lg cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg cursor-pointer"
                  >
                    Simpan CP
                  </button>
                </div>
              </form>
            )}

            {gradebook.cps.length === 0 ? (
              <div className="py-10 text-center">
                <p className="text-sm font-semibold text-[#0B1F3A]">
                  Belum ada Capaian Pembelajaran (CP) untuk mata pelajaran ini
                </p>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  Input CP sesuai mata pelajaran dan kelas yang diampu, lalu petakan ke komponen Formatif, Sumatif, dan SAS agar sistem dapat menganalisis ketercapaian setiap murid secara akurat.
                </p>
              </div>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-y border-slate-200 text-slate-700">
                      <th className="py-2.5 px-3 text-left w-20">Kode</th>
                      <th className="py-2.5 px-3 text-left min-w-[240px]">Deskripsi CP & Elemen</th>
                      {ALL_COMPONENT_CODES.map((code) => (
                        <th key={code} className="py-2.5 px-1 text-center font-mono w-9">
                          {code}
                        </th>
                      ))}
                      {gradebook.canEdit && <th className="py-2.5 px-3 text-right w-20">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {gradebook.cps.map((cp) => (
                      <tr key={cp.id} className="border-b border-slate-100 hover:bg-slate-50/70">
                        <td className="py-3 px-3 font-mono font-bold text-[#0B1F3A] align-top">
                          {cp.code}
                        </td>
                        <td className="py-3 px-3 align-top">
                          <div className="font-semibold text-slate-900">{cp.competency}</div>
                          {cp.element && (
                            <div className="text-[11px] text-slate-500 mt-0.5">Elemen: {cp.element}</div>
                          )}
                          <p className="text-slate-600 mt-1 leading-relaxed">{cp.description}</p>
                        </td>
                        {ALL_COMPONENT_CODES.map((code) => {
                          const disabled = ruleMap.get(code)?.enabled === false;
                          const checked = cp.mappedComponents.includes(code);
                          return (
                            <td key={code} className="py-3 px-1 text-center align-middle">
                              <input
                                type="checkbox"
                                disabled={!gradebook.canEdit || disabled}
                                checked={checked}
                                onChange={() => handleToggleCpMapping(cp, code)}
                                className="w-4 h-4 accent-[#0B1F3A] cursor-pointer disabled:opacity-30"
                                title={`Petakan ${cp.code} ke ${code}`}
                              />
                            </td>
                          );
                        })}
                        {gradebook.canEdit && (
                          <td className="py-3 px-3 text-right align-top whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openEditCpForm(cp)}
                              className="p-1.5 text-slate-500 hover:text-[#0B1F3A] cursor-pointer"
                              title="Edit CP"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCp(cp.id)}
                              className="p-1.5 text-slate-500 hover:text-red-600 cursor-pointer"
                              title="Hapus CP"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Per-Student CP Achievement Analysis Matrix */}
          {gradebook.cps.length > 0 && liveRows.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-[#0B1F3A] mb-1">
                Analisis Ketercapaian CP per Murid (KKTP: {gradebook.kktp})
              </h3>
              <p className="text-xs text-slate-500 mb-4">
                Dihitung murni dari nilai asesmen yang dipetakan ke masing-masing CP.
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-y border-slate-200 text-slate-700">
                      <th className="py-2 px-3 text-left">No</th>
                      <th className="py-2 px-3 text-left">Nama Murid</th>
                      {gradebook.cps.map((cp) => (
                        <th key={cp.id} className="py-2 px-3 text-center font-mono">
                          {cp.code}
                          <div className="text-[10px] font-normal text-slate-400">
                            {cp.mappedComponents.length > 0
                              ? cp.mappedComponents.join(', ')
                              : 'Belum dipetakan'}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {liveRows.map((row, i) => {
                      const achs = gradebook.cpAnalysisByStudent[row.studentId] || [];
                      return (
                        <tr key={row.studentId} className="border-b border-slate-100">
                          <td className="py-2 px-3 font-mono text-slate-500">{i + 1}</td>
                          <td className="py-2 px-3 font-medium text-slate-900">{row.studentName}</td>
                          {gradebook.cps.map((cp) => {
                            const a = achs.find((item) => item.cpId === cp.id);
                            return (
                              <td key={cp.id} className="py-2 px-3 text-center font-mono tabular-nums">
                                {a && a.averageScore !== null ? (
                                  <span
                                    className={
                                      a.achieved
                                        ? 'text-emerald-700 font-semibold'
                                        : 'text-amber-700 font-semibold'
                                    }
                                  >
                                    {formatScoreId(a.averageScore)}{' '}
                                    <span className="font-sans text-[11px] font-normal">
                                      ({a.achieved ? 'Tercapai' : 'Penguatan'})
                                    </span>
                                  </span>
                                ) : (
                                  <span className="text-slate-400">Belum dinilai</span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: AUTOMATIC REPORT DESCRIPTIONS ==================== */}
      {!loading && gradebook && activeTab === 'deskripsi' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-[#0B1F3A]">
                Generator Deskripsi Rapor Otomatis (Diksi &ldquo;Murid&rdquo;)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Deskripsi disusun otomatis berdasarkan CP yang benar-benar dinilai, memilih kekuatan tertinggi dan kompetensi yang perlu diperkuat. Periksa lalu klik Setujui sebelum dicetak pada rapor.
              </p>
            </div>
            {gradebook.canEdit && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleGenerateDescriptions(undefined, false)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#E6C36A]" />
                  Generate Deskripsi Semua Murid
                </button>
              </div>
            )}
          </div>

          {overwriteConfirmOpen && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Sebagian deskripsi telah diedit oleh guru sehingga tidak ditimpa otomatis. Apakah Anda ingin menimpa ulang deskripsi yang sudah diedit dengan hasil generator terbaru?
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setOverwriteConfirmOpen(false)}
                  className="px-3 py-1.5 bg-white border border-amber-300 rounded-md text-amber-900 cursor-pointer"
                >
                  Pertahankan Editan
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOverwriteConfirmOpen(false);
                    handleGenerateDescriptions(undefined, true);
                  }}
                  className="px-3 py-1.5 bg-amber-700 text-white font-semibold rounded-md cursor-pointer"
                >
                  Timpa Semua
                </button>
              </div>
            </div>
          )}

          {liveRows.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Belum ada murid pada kelas ini.
            </div>
          ) : (
            <div className="space-y-3">
              {liveRows.map((row, idx) => {
                const desc = gradebook.descriptionsByStudent[row.studentId];
                const achs = gradebook.cpAnalysisByStudent[row.studentId] || [];
                const isEditing = editingDescStudentId === row.studentId;

                return (
                  <div
                    key={row.studentId}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                      <div>
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <span className="font-mono text-xs text-slate-400">#{idx + 1}</span>
                          <h3 className="text-sm font-bold text-[#0B1F3A]">{row.studentName}</h3>
                          <span className="text-xs text-slate-400">·</span>
                          <span className="text-xs text-slate-600">
                            Nilai Akhir:{' '}
                            <strong className="font-mono text-slate-900">
                              {formatScoreId(row.finalScore)}
                            </strong>{' '}
                            ({row.predicate})
                          </span>
                          <span className="text-xs text-slate-400">·</span>
                          <span
                            className={`text-xs font-semibold ${
                              desc?.status === 'DISETUJUI'
                                ? 'text-emerald-700'
                                : desc?.status === 'DATA CAPAIAN BELUM LENGKAP'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            {desc?.status || 'DATA CAPAIAN BELUM LENGKAP'}
                          </span>
                        </div>
                        {achs.length > 0 && (
                          <div className="flex flex-wrap items-center gap-3 mt-1 text-[11px] text-slate-500 font-mono">
                            {achs.map((a) => (
                              <span key={a.cpId}>
                                {a.cpCode}:{' '}
                                <strong
                                  className={
                                    a.averageScore === null
                                      ? 'text-slate-400'
                                      : a.achieved
                                        ? 'text-emerald-700'
                                        : 'text-amber-700'
                                  }
                                >
                                  {a.averageScore !== null ? formatScoreId(a.averageScore) : '—'}
                                </strong>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {gradebook.canEdit && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleGenerateDescriptions(row.studentId, true)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg cursor-pointer"
                            >
                              <RefreshCw className="w-3 h-3" />
                              Generate
                            </button>
                            {!isEditing && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDescStudentId(row.studentId);
                                  setDescDraftText(desc?.finalText || '');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" />
                                Edit
                              </button>
                            )}
                            {desc?.finalText && desc.status !== 'DISETUJUI' && !isEditing && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleSaveDescription(row.studentId, desc.finalText, true)
                                }
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Setujui
                              </button>
                            )}
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => setPreviewStudentId(row.studentId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-[#FDF9EF] border border-[#C69214]/40 text-[#966B0B] hover:bg-[#FBF3DF] rounded-lg cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Pratinjau Rapor
                        </button>
                      </div>
                    </div>

                    {desc?.needsUpdate && (
                      <div className="flex items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 px-3 py-2 rounded-lg">
                        <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                        <span>
                          Nilai asesmen atau CP mengalami perubahan setelah deskripsi ini dibuat. Klik <strong>Generate</strong> untuk memperbarui atau periksa kembali secara manual.
                        </span>
                      </div>
                    )}

                    {isEditing ? (
                      <div className="space-y-2.5">
                        <textarea
                          rows={3}
                          value={descDraftText}
                          onChange={(e) => setDescDraftText(e.target.value)}
                          className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B1F3A]"
                          placeholder="Tulis deskripsi rapor menggunakan kata Murid..."
                        />
                        {/\b(peserta didik|siswa)\b/i.test(descDraftText) && (
                          <p className="text-xs text-red-600">
                            Peringatan diksi: Gunakan kata &ldquo;Murid&rdquo; dan hindari kata &ldquo;siswa&rdquo; atau &ldquo;peserta didik&rdquo;.
                          </p>
                        )}
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingDescStudentId(null)}
                            className="px-3 py-1.5 text-xs text-slate-600 border border-slate-300 rounded-lg cursor-pointer"
                          >
                            Batal
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleSaveDescription(row.studentId, descDraftText, false)
                            }
                            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg cursor-pointer"
                          >
                            Simpan Edit
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleSaveDescription(row.studentId, descDraftText, true)
                            }
                            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                          >
                            Simpan & Setujui
                          </button>
                        </div>
                      </div>
                    ) : desc?.finalText ? (
                      <p className="text-sm text-slate-800 leading-relaxed bg-slate-50/70 p-3.5 rounded-lg border border-slate-100">
                        {desc.finalText}
                      </p>
                    ) : (
                      <p className="text-xs text-slate-500 italic bg-slate-50 p-3.5 rounded-lg border border-dashed border-slate-200">
                        DATA CAPAIAN BELUM LENGKAP — Pastikan CP telah ditambahkan, dipetakan ke komponen asesmen, dan nilai asesmen yang dipetakan telah terisi.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Rapor Preview Modal */}
      {previewStudentId && (
        <RaporPreviewModal
          studentId={previewStudentId}
          semesterId={selectedSemesterId}
          academicYearId={selectedYearId}
          onClose={() => setPreviewStudentId(null)}
        />
      )}
    </div>
  );
}
