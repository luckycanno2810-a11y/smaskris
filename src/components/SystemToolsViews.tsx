import React, { useEffect, useState } from 'react';
import {
  FileSpreadsheet,
  RefreshCw,
  ExternalLink,
  Download,
  Database,
  ShieldCheck,
  AlertTriangle,
  Search,
  LogOut,
  CheckCircle2,
} from 'lucide-react';
import {
  AcademicYear,
  ActivityLog,
  SchoolSettings,
  Semester,
} from '../types/academic';
import { apiFetch } from '../lib/api';
import {
  createAcademicSpreadsheet,
  extractSpreadsheetId,
  getGoogleAccessToken,
  initGoogleWorkspaceAuth,
  signInWithGoogleSheets,
  signOutGoogleSheets,
  syncAll22SheetsToGoogle,
  testGoogleSheetConnection,
} from '../lib/googleSheets';
import { export22SheetsWorkbookXlsx } from '../lib/exporters';
import { subscribeRealtime } from '../lib/realtime';
import { useToast } from './ToastContext';

const TWENTY_TWO_SHEETS = [
  'USERS', 'GURU', 'MURID', 'KELAS', 'MATA_PELAJARAN', 'PEMBAGIAN_TUGAS',
  'WALI_KELAS', 'NILAI_FORMATIF', 'NILAI_SUMATIF', 'NILAI_SAS', 'KOMPONEN_PENILAIAN',
  'CAPAIAN_PEMBELAJARAN', 'PEMETAAN_CP', 'HASIL_KETERCAPAIAN_CP', 'DESKRIPSI_RAPOR',
  'KKTP', 'NILAI_AKHIR', 'LEGER', 'PERINGKAT', 'TAHUN_PELAJARAN', 'SEMESTER', 'LOG_AKTIVITAS',
];

const GRADE_SYNC_SHEETS = [
  'NILAI_FORMATIF',
  'NILAI_SUMATIF',
  'NILAI_SAS',
  'NILAI_AKHIR',
  'LEGER',
  'PERINGKAT',
];

// ==================== 1. GOOGLE SHEETS 22-SHEET INTEGRATION ====================

export function GoogleSheetsView({
  school,
  activeYear,
  activeSemester,
  onRefreshBootstrap,
}: {
  school: SchoolSettings;
  activeYear?: AcademicYear;
  activeSemester?: Semester;
  onRefreshBootstrap: () => void;
}) {
  const { notify } = useToast();
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);
  const [hasToken, setHasToken] = useState(Boolean(getGoogleAccessToken()));
  const [sheetIdInput, setSheetIdInput] = useState(school.googleSheetId || '');
  const [syncing, setSyncing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [confirmModal, setConfirmModal] = useState<'create' | 'sync' | 'test_grades' | null>(null);
  const [lastResult, setLastResult] = useState<string>('');
  const [testReport, setTestReport] = useState<{
    checkedAt: string;
    spreadsheetTitle?: string;
    externalConnected: boolean;
    sheetCounts: Array<{ name: string; rows: number }>;
  } | null>(null);

  useEffect(() => {
    const unsub = initGoogleWorkspaceAuth(
      (user) => {
        setGoogleEmail(user.email || user.displayName || 'Akun Google Terhubung');
        setHasToken(true);
      },
      () => {
        setGoogleEmail(null);
        setHasToken(false);
      }
    );
    const unsubWs = subscribeRealtime((msg) => {
      if (msg.type === 'sheets:synced') {
        onRefreshBootstrap();
      }
    });
    return () => {
      unsub();
      unsubWs();
    };
  }, [onRefreshBootstrap]);

  const handleGoogleLogin = async () => {
    try {
      const { user } = await signInWithGoogleSheets();
      setGoogleEmail(user.email || user.displayName || 'Akun Google Terhubung');
      setHasToken(true);
      notify('success', 'Akun Google berhasil terhubung');
    } catch (err: any) {
      notify('error', 'Autentikasi Google gagal', err.message);
    }
  };

  const handleGoogleDisconnect = async () => {
    await signOutGoogleSheets();
    setGoogleEmail(null);
    setHasToken(false);
    notify('info', 'Koneksi akun Google diputus');
  };

  const handleRunPrecheck = async () => {
    setTesting(true);
    try {
      const payloadRes = await apiFetch<{ sheets: Record<string, Array<Array<string | number>>> }>(
        `/api/sheets/payload?academicYearId=${encodeURIComponent(school.activeAcademicYearId)}&semesterId=${encodeURIComponent(school.activeSemesterId)}`
      );

      const sheetCounts = Object.entries(payloadRes.sheets).map(([name, rows]) => ({
        name,
        rows: Math.max(0, rows.length - 1),
      }));

      const token = getGoogleAccessToken();
      const cleanId = extractSpreadsheetId(sheetIdInput);
      let externalConnected = false;
      let spreadsheetTitle: string | undefined;

      if (token && cleanId) {
        const conn = await testGoogleSheetConnection(token, cleanId);
        externalConnected = true;
        spreadsheetTitle = conn.title;
      }

      setTestReport({
        checkedAt: new Date().toLocaleString('id-ID'),
        spreadsheetTitle,
        externalConnected,
        sheetCounts,
      });

      notify(
        'success',
        'Uji pra-cek sinkronisasi selesai',
        externalConnected
          ? `Terhubung ke spreadsheet "${spreadsheetTitle}".`
          : 'Payload 22 sheet siap disinkronkan ke Google Sheets.'
      );
    } catch (err: any) {
      notify('error', 'Uji koneksi gagal', err.message);
    } finally {
      setTesting(false);
    }
  };

  const executeGoogleSync = async (mode: 'create' | 'sync' | 'test_grades') => {
    setConfirmModal(null);
    const token = getGoogleAccessToken();
    if (!token) {
      notify('warning', 'Silakan masuk dengan Google terlebih dahulu');
      return;
    }

    setSyncing(true);
    try {
      const payloadRes = await apiFetch<{ sheets: Record<string, Array<Array<string | number>>> }>(
        `/api/sheets/payload?academicYearId=${encodeURIComponent(school.activeAcademicYearId)}&semesterId=${encodeURIComponent(school.activeSemesterId)}`
      );

      let targetId = extractSpreadsheetId(sheetIdInput);
      let targetUrl = school.googleSheetUrl;

      if (mode === 'create' || !targetId) {
        const title = `SIAKAD ${school.schoolName} (${activeYear?.name || '2025-2026'} - ${activeSemester?.name || 'Ganjil'})`;
        const targetTabs =
          mode === 'test_grades' ? GRADE_SYNC_SHEETS : Object.keys(payloadRes.sheets);
        const created = await createAcademicSpreadsheet(token, title, targetTabs);
        targetId = created.spreadsheetId;
        targetUrl = created.spreadsheetUrl;
        setSheetIdInput(targetId);
      }

      const result = await syncAll22SheetsToGoogle(
        token,
        targetId,
        payloadRes.sheets,
        mode === 'test_grades' ? GRADE_SYNC_SHEETS : undefined
      );

      await apiFetch('/api/sheets/metadata', {
        method: 'PUT',
        body: JSON.stringify({
          googleSheetId: targetId,
          googleSheetUrl:
            targetUrl || `https://docs.google.com/spreadsheets/d/${targetId}/edit`,
        }),
      });

      setTestReport({
        checkedAt: new Date().toLocaleString('id-ID'),
        spreadsheetTitle: result.spreadsheetTitle,
        externalConnected: true,
        sheetCounts: result.sheetDetails,
      });

      setLastResult(
        mode === 'test_grades'
          ? `Uji sinkronisasi data nilai berhasil: ${result.updatedSheets} sheet nilai & leger (${result.totalCells} sel) tersinkron ke "${result.spreadsheetTitle}".`
          : `Berhasil menyinkronkan ${result.updatedSheets} sheet (${result.totalCells} sel diperbarui) ke "${result.spreadsheetTitle}".`
      );
      notify(
        'success',
        mode === 'test_grades'
          ? 'Uji sinkronisasi data nilai berhasil'
          : 'Sinkronisasi Google Sheets berhasil',
        `${result.updatedSheets} tab (${result.totalCells} sel) diperbarui.`
      );
      onRefreshBootstrap();
    } catch (err: any) {
      notify('error', 'Sinkronisasi Google Sheets gagal', err.message);
    } finally {
      setSyncing(false);
    }
  };

  const handleDownload22SheetExcel = async () => {
    try {
      const payloadRes = await apiFetch<{ sheets: Record<string, Array<Array<string | number>>> }>(
        `/api/sheets/payload?academicYearId=${encodeURIComponent(school.activeAcademicYearId)}&semesterId=${encodeURIComponent(school.activeSemesterId)}`
      );
      await export22SheetsWorkbookXlsx(
        payloadRes.sheets,
        activeYear?.name || '2025-2026',
        activeSemester?.name || 'Ganjil'
      );
      notify('success', 'Workbook 22 Sheet (.xlsx) diunduh');
    } catch (err: any) {
      notify('error', 'Gagal mengekspor Excel', err.message);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-[#0B1F3A]">Integrasi Google Sheets (22 Sheet Terstruktur)</h1>
        <p className="text-xs text-slate-500">
          Sinkronisasi satu arah yang aman dari database utama ke Google Sheets. Password akun tidak pernah dikirim dalam teks biasa ke Google Sheets.
        </p>
      </div>

      {/* Google Account Connection Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <h2 className="text-sm font-bold text-[#0B1F3A]">Koneksi Google Sheets</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {hasToken
                ? `Terhubung sebagai ${googleEmail}`
                : 'Masuk dengan akun Google untuk membuat atau menyinkronkan spreadsheet sekolah.'}
            </p>
          </div>

          {!hasToken ? (
            <button
              type="button"
              onClick={handleGoogleLogin}
              className="inline-flex items-center gap-3 px-4 py-2.5 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg shadow-xs text-sm font-medium text-slate-800 cursor-pointer self-start"
            >
              <svg viewBox="0 0 48 48" className="w-5 h-5">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
              </svg>
              Sign in with Google
            </button>
          ) : (
            <button
              type="button"
              onClick={handleGoogleDisconnect}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer self-start"
            >
              <LogOut className="w-3.5 h-3.5" />
              Putus Koneksi Google
            </button>
          )}
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              ID atau URL Google Spreadsheet Eksternal (kosongkan jika ingin membuat spreadsheet baru)
            </label>
            <input
              type="text"
              value={sheetIdInput}
              onChange={(e) => setSheetIdInput(e.target.value)}
              placeholder="Tempel URL Google Sheets atau ID Spreadsheet, misal: 1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={testing || syncing}
              onClick={handleRunPrecheck}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0B1F3A] bg-[#F0F4FA] border border-[#0B1F3A]/20 hover:bg-[#E2EBF6] disabled:opacity-45 rounded-lg cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {testing ? 'Menguji Koneksi...' : 'Uji Koneksi & Pra-Cek Nilai'}
            </button>
            <button
              type="button"
              disabled={!hasToken || syncing}
              onClick={() => setConfirmModal('test_grades')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 rounded-lg cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Uji Sinkronisasi Data Nilai
            </button>
            <button
              type="button"
              disabled={!hasToken || syncing}
              onClick={() => setConfirmModal('create')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] disabled:opacity-45 rounded-lg cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Buat Spreadsheet Baru & Sinkron 22 Sheet
            </button>
            <button
              type="button"
              disabled={!hasToken || !sheetIdInput.trim() || syncing}
              onClick={() => setConfirmModal('sync')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#C69214] hover:bg-[#B4820E] text-[#071426] disabled:opacity-45 rounded-lg cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Menyinkronkan...' : 'Sinkronkan 22 Sheet'}
            </button>
            <button
              type="button"
              onClick={handleDownload22SheetExcel}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Unduh Excel 22 Sheet
            </button>
          </div>
        </div>

        {testReport && (
          <div className="p-4 rounded-lg bg-[#FDF9EF] border border-[#C69214]/40 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-[#0B1F3A]">
                Hasil Pemeriksaan & Sinkronisasi ({testReport.checkedAt})
              </p>
              <span
                className={
                  testReport.externalConnected
                    ? 'text-emerald-700 font-semibold'
                    : 'text-amber-700 font-semibold'
                }
              >
                {testReport.externalConnected
                  ? `Spreadsheet Eksternal Terverifikasi: ${testReport.spreadsheetTitle}`
                  : 'Payload Database Siap — Masuk Google untuk Menguji Spreadsheet Eksternal'}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 font-mono">
              {testReport.sheetCounts
                .filter((s) => GRADE_SYNC_SHEETS.includes(s.name) || testReport.sheetCounts.length <= 6)
                .map((s) => (
                  <div
                    key={s.name}
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded text-[11px]"
                  >
                    <p className="font-semibold text-[#0B1F3A] truncate">{s.name}</p>
                    <p className="text-slate-500">{s.rows} baris</p>
                  </div>
                ))}
            </div>
          </div>
        )}

        {(school.lastSyncedAt || lastResult) && (
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-[#0B1F3A]">
                {lastResult || 'Sinkronisasi terakhir tercatat.'}
              </p>
              {school.lastSyncedAt && (
                <p className="text-slate-500 mt-0.5">
                  Waktu sinkronisasi terakhir:{' '}
                  <span className="font-mono">{new Date(school.lastSyncedAt).toLocaleString('id-ID')}</span>
                </p>
              )}
            </div>
            {school.googleSheetUrl && (
              <a
                href={school.googleSheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0B1F3A] hover:underline"
              >
                Buka Google Sheets
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        )}
      </div>

      {/* 22-Sheet Structure Blueprint */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h3 className="text-sm font-bold text-[#0B1F3A] mb-3">Struktur 22 Sheet Akademik Tersinkronisasi</h3>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 text-xs font-mono">
          {TWENTY_TWO_SHEETS.map((sheet, idx) => (
            <div key={sheet} className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-slate-700">
              <span className="text-slate-400 mr-1.5">{String(idx + 1).padStart(2, '0')}.</span>
              {sheet}
            </div>
          ))}
        </div>
      </div>

      {/* Mandatory Confirmation Dialog before mutating Google Sheets */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-[#0B1F3A]">
                  {confirmModal === 'create'
                    ? 'Konfirmasi Pembuatan Google Spreadsheet Baru'
                    : confirmModal === 'test_grades'
                      ? 'Konfirmasi Uji Sinkronisasi Data Nilai ke Google Sheets'
                      : 'Konfirmasi Penimpaan Data Google Sheets'}
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  {confirmModal === 'create'
                    ? 'Tindakan ini akan membuat file Google Spreadsheet baru pada akun Google Anda dan mengisi seluruh 22 sheet akademik SMAS Kristen Amahai (tanpa password teks biasa).'
                    : confirmModal === 'test_grades'
                      ? `Tindakan ini akan menyinkronkan 6 sheet data nilai & leger (${GRADE_SYNC_SHEETS.join(', ')}) ke ${sheetIdInput.trim() ? `Spreadsheet eksternal "${extractSpreadsheetId(sheetIdInput)}"` : 'Google Spreadsheet baru pada akun Google Anda'}.`
                      : `Tindakan ini akan menghapus isi lama dan menimpa seluruh 22 sheet pada Spreadsheet ID "${extractSpreadsheetId(sheetIdInput)}" dengan data terbaru dari database SIAKAD.`}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="px-3.5 py-2 text-xs text-slate-600 border border-slate-300 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => executeGoogleSync(confirmModal)}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg cursor-pointer"
              >
                Konfirmasi & Sinkronkan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ==================== 2. BACKUP DATA ====================

export function BackupView({
  activeYear,
  activeSemester,
}: {
  activeYear?: AcademicYear;
  activeSemester?: Semester;
}) {
  const { notify } = useToast();
  const [exporting, setExporting] = useState(false);

  const handleDownloadJsonBackup = async () => {
    setExporting(true);
    try {
      const data = await apiFetch<any>('/api/backup/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Backup_SIAKAD_SMAS_Kristen_Amahai_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notify('success', 'Backup database berhasil diunduh');
    } catch (err: any) {
      notify('error', 'Backup gagal', err.message);
    } finally {
      setExporting(false);
    }
  };

  const handleDownload22Excel = async () => {
    try {
      const res = await apiFetch<{ sheets: Record<string, Array<Array<string | number>>> }>(
        '/api/sheets/payload'
      );
      export22SheetsWorkbookXlsx(
        res.sheets,
        activeYear?.name || '2025-2026',
        activeSemester?.name || 'Ganjil'
      );
      notify('success', 'Arsip Excel 22 sheet diunduh');
    } catch (err: any) {
      notify('error', 'Ekspor gagal', err.message);
    }
  };

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="text-xl font-bold text-[#0B1F3A]">Backup & Arsip Database Akademik</h1>
        <p className="text-xs text-slate-500">
          Unduh salinan cadangan berkala seluruh data sekolah (guru, murid, nilai, CP, deskripsi rapor, leger, dan log aktivitas).
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-lg bg-[#F0F4FA] flex items-center justify-center">
              <Database className="w-5 h-5 text-[#0B1F3A]" />
            </div>
            <h2 className="text-sm font-bold text-[#0B1F3A]">Cadangan Penuh Database (.JSON)</h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              Mencakup seluruh tabel relasional aktif beserta riwayat perubahan nilai dan catatan audit.
            </p>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={handleDownloadJsonBackup}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg cursor-pointer"
          >
            <Download className="w-4 h-4" />
            {exporting ? 'Menyiapkan Backup...' : 'Unduh Backup JSON'}
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-lg bg-[#FDF9EF] flex items-center justify-center">
              <FileSpreadsheet className="w-5 h-5 text-[#966B0B]" />
            </div>
            <h2 className="text-sm font-bold text-[#0B1F3A]">Arsip Workbook 22 Sheet (.XLSX)</h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              Unduh seluruh 22 struktur tabel akademik dalam satu file Excel siap simpan dan audit sekolah.
            </p>
          </div>
          <button
            type="button"
            onClick={handleDownload22Excel}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold bg-white border border-[#0B1F3A] text-[#0B1F3A] hover:bg-[#F0F4FA] rounded-lg cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Unduh Workbook Excel
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start gap-3 text-xs text-slate-600">
        <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          Database SQLite tersimpan secara permanen di server dengan mode WAL (Write-Ahead Logging) dan integritas relasi kunci asing. Data tidak akan hilang saat halaman dimuat ulang.
        </p>
      </div>
    </div>
  );
}

// ==================== 3. LOG AKTIVITAS ====================

export function ActivityLogsView() {
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    apiFetch<{ logs: ActivityLog[] }>('/api/logs?limit=250')
      .then((res) => setLogs(res.logs))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const filtered = logs.filter(
    (l) =>
      l.userFullName.toLowerCase().includes(search.toLowerCase()) ||
      l.action.toLowerCase().includes(search.toLowerCase()) ||
      l.detail.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Log Aktivitas Sistem</h1>
          <p className="text-xs text-slate-500">
            Catatan audit permanen untuk login, input/perubahan nilai (sebelum dan sesudah), CP, deskripsi rapor, serta penguncian penilaian.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer self-start"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Muat Ulang
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-100">
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari pengguna, aksi, atau detail perubahan..."
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        {loading ? (
          <p className="p-10 text-center text-xs text-slate-500">Memuat log aktivitas...</p>
        ) : (
          <div className="overflow-x-auto max-h-[540px]">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                  <th className="py-2.5 px-4">Waktu</th>
                  <th className="py-2.5 px-4">Pengguna</th>
                  <th className="py-2.5 px-4">Aksi</th>
                  <th className="py-2.5 px-4">Detail</th>
                  <th className="py-2.5 px-4">Sebelum → Sesudah</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((l) => (
                  <tr key={l.id} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                      {new Date(l.createdAt).toLocaleString('id-ID')}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-[#0B1F3A]">{l.userFullName}</div>
                      <div className="text-[11px] font-mono text-slate-400">
                        {l.username} · {l.role}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-slate-800 whitespace-nowrap">
                      {l.action}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">{l.detail}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                      {l.oldValue !== null || l.newValue !== null
                        ? `${l.oldValue ?? '—'} → ${l.newValue ?? '—'}`
                        : '—'}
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
