import React, { useEffect, useState } from 'react';
import { X, Printer, CheckCircle2, AlertTriangle } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatScoreId } from '../lib/grading';
import { downloadRaporPdf } from '../lib/exporters';
import { SchoolLogo } from './SchoolLogo';

interface RaporPreviewModalProps {
  studentId: string;
  semesterId: string;
  academicYearId: string;
  onClose: () => void;
}

export function RaporPreviewModal({
  studentId,
  semesterId,
  academicYearId,
  onClose,
}: RaporPreviewModalProps) {
  const [rapor, setRapor] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch(
      `/api/rapor/${encodeURIComponent(studentId)}?semesterId=${encodeURIComponent(semesterId)}&academicYearId=${encodeURIComponent(academicYearId)}`
    )
      .then((d) => {
        if (active) setRapor(d);
      })
      .catch((err) => {
        if (active) setError(err.message || 'Gagal memuat pratinjau rapor.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [studentId, semesterId, academicYearId]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-xl border border-slate-200 max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h3 className="text-base font-bold text-[#0B1F3A]">Pratinjau Rapor Murid</h3>
            <p className="text-xs text-slate-500">Periksa kelengkapan nilai dan deskripsi sebelum mengunduh PDF</p>
          </div>
          <div className="flex items-center gap-2">
            {rapor && (
              <button
                type="button"
                onClick={() => downloadRaporPdf(rapor)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Unduh Rapor PDF
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
              aria-label="Tutup pratinjau"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto flex-1 bg-slate-50">
          {loading && <p className="text-sm text-slate-500 py-10 text-center">Memuat pratinjau rapor...</p>}
          {error && <p className="text-sm text-red-600 py-10 text-center">{error}</p>}

          {rapor && (
            <div className="bg-white border border-slate-300 rounded-lg p-8 shadow-sm text-slate-900 space-y-6">
              {/* Kop Surat */}
              <div className="flex items-center gap-4 pb-4 border-b-2 border-[#0B1F3A]">
                <SchoolLogo src={rapor.school.logoUrl} size="lg" />
                <div className="flex-1 text-center pr-12">
                  <h4 className="text-lg font-serif font-bold text-[#0B1F3A]">
                    {rapor.school.schoolName}
                  </h4>
                  <p className="text-xs text-slate-600">{rapor.school.address}</p>
                  <p className="text-xs text-slate-500">{rapor.school.location}</p>
                </div>
              </div>

              <div className="text-center">
                <h5 className="text-sm font-bold tracking-wide text-[#0B1F3A]">
                  LAPORAN HASIL BELAJAR MURID
                </h5>
              </div>

              {/* Student Identity */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 p-4 rounded-lg border border-slate-200">
                <div className="space-y-1">
                  <p><span className="text-slate-500 inline-block w-28">Nama Murid</span>: <strong className="text-slate-900">{rapor.student.fullName}</strong></p>
                  <p><span className="text-slate-500 inline-block w-28">NIS / NISN</span>: <span className="font-mono">{rapor.student.nis || '—'} / {rapor.student.nisn || '—'}</span></p>
                  <p><span className="text-slate-500 inline-block w-28">Sekolah</span>: {rapor.school.schoolName}</p>
                </div>
                <div className="space-y-1">
                  <p><span className="text-slate-500 inline-block w-28">Kelas</span>: <strong>{rapor.classRoom.name}</strong></p>
                  <p><span className="text-slate-500 inline-block w-28">Semester</span>: {rapor.semester.name}</p>
                  <p><span className="text-slate-500 inline-block w-28">Tahun Pelajaran</span>: <span className="font-mono">{rapor.academicYear.name}</span></p>
                </div>
              </div>

              {/* Subjects Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse border border-slate-300">
                  <thead>
                    <tr className="bg-[#0B1F3A] text-white">
                      <th className="border border-slate-300 px-2.5 py-2 w-10 text-center">No</th>
                      <th className="border border-slate-300 px-3 py-2 text-left">Mata Pelajaran</th>
                      <th className="border border-slate-300 px-2 py-2 w-14 text-center">KKTP</th>
                      <th className="border border-slate-300 px-2.5 py-2 w-20 text-center">Nilai Akhir</th>
                      <th className="border border-slate-300 px-2.5 py-2 w-24 text-center">Predikat</th>
                      <th className="border border-slate-300 px-3 py-2 text-left">Capaian Kompetensi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rapor.subjects.map((s: any, idx: number) => (
                      <tr key={s.subjectId} className="odd:bg-white even:bg-slate-50/70">
                        <td className="border border-slate-300 px-2 py-2 text-center font-mono">{idx + 1}</td>
                        <td className="border border-slate-300 px-3 py-2 font-medium">{s.subjectName}</td>
                        <td className="border border-slate-300 px-2 py-2 text-center font-mono tabular-nums">{s.kktp}</td>
                        <td className="border border-slate-300 px-2 py-2 text-center font-mono font-semibold tabular-nums">
                          {formatScoreId(s.finalScore)}
                        </td>
                        <td className="border border-slate-300 px-2 py-2 text-center">{s.predicate}</td>
                        <td className="border border-slate-300 px-3 py-2 leading-relaxed">
                          {s.isApproved ? (
                            <span className="text-slate-800">{s.description}</span>
                          ) : s.draftDescription ? (
                            <span className="text-amber-800">
                              {s.draftDescription}{' '}
                              <em className="text-amber-600">(Draft — belum disetujui guru)</em>
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">Data capaian pembelajaran belum lengkap.</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Approval notice */}
              <div className="flex items-center gap-2 text-xs">
                {rapor.summary.allDescriptionsApproved ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                    <CheckCircle2 className="w-4 h-4" /> Seluruh deskripsi mata pelajaran telah disetujui guru.
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-amber-700 font-medium">
                    <AlertTriangle className="w-4 h-4" /> Sebagian deskripsi masih berstatus draft atau belum lengkap.
                  </span>
                )}
              </div>

              {/* Homeroom Note & Signatures */}
              <div className="p-4 border border-slate-300 rounded-lg text-xs space-y-2">
                <p className="font-semibold text-[#0B1F3A]">Catatan Wali Kelas:</p>
                <p className="text-slate-700">
                  {rapor.homeroomNote?.note || 'Belum ada catatan khusus dari wali kelas.'}
                </p>
                <p className="text-slate-500 pt-1">
                  Ketidakhadiran: Sakit {rapor.homeroomNote?.attendanceSick || 0} hari · Izin{' '}
                  {rapor.homeroomNote?.attendancePermit || 0} hari · Tanpa Keterangan{' '}
                  {rapor.homeroomNote?.attendanceAbsent || 0} hari
                </p>
              </div>

              <div className="grid grid-cols-2 gap-8 pt-4 text-xs">
                <div>
                  <p>Mengetahui,</p>
                  <p>Kepala Sekolah,</p>
                  <div className="h-16" />
                  <p className="font-bold underline">{rapor.school.principalName}</p>
                  {rapor.school.principalNip && <p>NIP. {rapor.school.principalNip}</p>}
                </div>
                <div className="text-right sm:text-left sm:pl-16">
                  <p>{rapor.school.documentCity}, {rapor.school.reportDate || ''}</p>
                  <p>Wali Kelas {rapor.classRoom.name},</p>
                  <div className="h-16" />
                  <p className="font-bold underline">
                    {rapor.classRoom.homeroomTeacherName || '_______________________'}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
