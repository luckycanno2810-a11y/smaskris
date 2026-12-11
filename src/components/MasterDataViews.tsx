import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Search,
  Upload,
  Download,
  Edit3,
  Trash2,
  KeyRound,
  UserPlus,
  Printer,
  CheckCircle2,
  AlertTriangle,
  Power,
  RefreshCw,
} from 'lucide-react';
import {
  ClassRoom,
  HomeroomAssignment,
  SchoolSettings,
  Student,
  Subject,
  Teacher,
  TeachingAssignment,
  UserAccount,
  UserRole,
} from '../types/academic';
import { apiFetch } from '../lib/api';
import {
  downloadAccountsPdf,
  downloadStudentTemplateXlsx,
  downloadTeacherTemplateXlsx,
  parseExcelFile,
} from '../lib/exporters';
import { useToast } from './ToastContext';
import { subscribeRealtime } from '../lib/realtime';

const sortByNameAlpha = <T extends { fullName: string }>(list: T[]): T[] =>
  [...list].sort((a, b) => a.fullName.localeCompare(b.fullName, 'id', { sensitivity: 'base' }));

// ==================== 1. DATA GURU ====================

export function TeachersView({ onRefreshBootstrap }: { onRefreshBootstrap: () => void }) {
  const { notify } = useToast();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [search, setSearch] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Teacher | null>(null);
  const [fullName, setFullName] = useState('');
  const [nip, setNip] = useState('');
  const [position, setPosition] = useState('Guru Mata Pelajaran');
  const [notes, setNotes] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    const res = await apiFetch<{ teachers: Teacher[] }>('/api/teachers');
    setTeachers(sortByNameAlpha(res.teachers));
  };

  useEffect(() => {
    load();
    return subscribeRealtime((msg) => {
      if (msg.type === 'teachers:updated') {
        load();
      }
    });
  }, []);

  const openAdd = () => {
    setEditing(null);
    setFullName('');
    setNip('');
    setPosition('Guru Mata Pelajaran');
    setNotes('');
    setFormOpen(true);
  };

  const openEdit = (t: Teacher) => {
    setEditing(t);
    setFullName(t.fullName);
    setNip(t.nip);
    setPosition(t.position);
    setNotes(t.notes);
    setFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editing) {
        await apiFetch(`/api/teachers/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({ fullName, nip, position, notes }),
        });
      } else {
        await apiFetch('/api/teachers', {
          method: 'POST',
          body: JSON.stringify({ fullName, nip, position, notes }),
        });
      }
      setFormOpen(false);
      notify('success', 'Data berhasil disimpan');
      await load();
      onRefreshBootstrap();
    } catch (err: any) {
      notify('error', 'Data gagal disimpan', err.message);
    }
  };

  const toggleActive = async (t: Teacher) => {
    try {
      await apiFetch(`/api/teachers/${t.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !t.isActive }),
      });
      notify('success', t.isActive ? 'Guru dinonaktifkan' : 'Guru diaktifkan kembali');
      await load();
    } catch (err: any) {
      notify('error', 'Gagal mengubah status guru', err.message);
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const rows = await parseExcelFile(file);
      const items = rows.map((r) => ({
        fullName: r.NAMA_LENGKAP || r['Nama Lengkap'] || r.Nama || '',
        nip: r.NIP || '',
        position: r.JABATAN || r.Jabatan || 'Guru Mata Pelajaran',
        notes: r.KETERANGAN || r.Keterangan || '',
      }));
      const res = await apiFetch<{ added: number }>('/api/teachers/import', {
        method: 'POST',
        body: JSON.stringify({ items }),
      });
      notify('success', 'Impor guru selesai', `${res.added} guru baru ditambahkan.`);
      await load();
    } catch (err: any) {
      notify('error', 'Impor gagal', err.message);
    }
  };

  const filtered = sortByNameAlpha(
    teachers.filter(
      (t) =>
        t.fullName.toLowerCase().includes(search.toLowerCase()) ||
        t.notes.toLowerCase().includes(search.toLowerCase()) ||
        t.position.toLowerCase().includes(search.toLowerCase())
    )
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Data Guru SMAS Kristen Amahai</h1>
          <p className="text-xs text-slate-500">
            Total {teachers.length} pendidik resmi terdaftar. Atur penugasan mengajar pada menu Pembagian Tugas Guru.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={downloadTeacherTemplateXlsx}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Template
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Impor Excel
          </button>
          <input ref={fileRef} type="file" accept=".xlsx,.xls" onChange={handleImport} className="hidden" />
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Tambah Guru
          </button>
        </div>
      </div>

      {formOpen && (
        <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#0B1F3A]">
            {editing ? 'Edit Data Guru' : 'Tambah Data Guru Baru'}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <input
              type="text"
              placeholder="Nama lengkap beserta gelar *"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="NIP (opsional)"
              value={nip}
              onChange={(e) => setNip(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
            <input
              type="text"
              placeholder="Jabatan"
              value={position}
              onChange={(e) => setPosition(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Keterangan penugasan"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-3.5 py-1.5 text-xs border border-slate-300 rounded-lg cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg cursor-pointer"
            >
              Simpan
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-100">
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama guru, jabatan, atau mapel..."
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                <th className="py-2.5 px-4 w-10">No</th>
                <th className="py-2.5 px-4">Nama Lengkap</th>
                <th className="py-2.5 px-4">Jabatan</th>
                <th className="py-2.5 px-4">Keterangan Tugas</th>
                <th className="py-2.5 px-4">Akun</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((t, i) => (
                <tr key={t.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="py-2.5 px-4 font-mono text-slate-500">{i + 1}</td>
                  <td className="py-2.5 px-4 font-semibold text-[#0B1F3A]">{t.fullName}</td>
                  <td className="py-2.5 px-4 text-slate-700">{t.position}</td>
                  <td className="py-2.5 px-4 text-slate-600">{t.notes || '—'}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-600">
                    {t.username || <span className="font-sans text-slate-400">Belum dibuat</span>}
                  </td>
                  <td className="py-2.5 px-4">
                    <span className={t.isActive ? 'text-emerald-700 font-semibold' : 'text-red-600 font-semibold'}>
                      {t.isActive ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openEdit(t)}
                      className="p-1.5 text-slate-500 hover:text-[#0B1F3A] cursor-pointer"
                      title="Edit Guru"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleActive(t)}
                      className="p-1.5 text-slate-500 hover:text-amber-700 cursor-pointer"
                      title={t.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                    >
                      <Power className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ==================== 2. DATA MURID ====================

export function StudentsView({
  classes,
  canEdit,
  fixedClassId,
  onRefreshBootstrap,
}: {
  classes: ClassRoom[];
  canEdit: boolean;
  fixedClassId?: string | null;
  onRefreshBootstrap: () => void;
}) {
  const { notify } = useToast();
  const [students, setStudents] = useState<Student[]>([]);
  const [filterClassId, setFilterClassId] = useState(fixedClassId || '');
  const [search, setSearch] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Student | null>(null);
  const [fullName, setFullName] = useState('');
  const [nis, setNis] = useState('');
  const [nisn, setNisn] = useState('');
  const [gender, setGender] = useState<'L' | 'P'>('L');
  const [classId, setClassId] = useState(fixedClassId || classes[0]?.id || '');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    const q = filterClassId ? `?classId=${encodeURIComponent(filterClassId)}` : '';
    const res = await apiFetch<{ students: Student[] }>(`/api/students${q}`);
    setStudents(sortByNameAlpha(res.students));
  };

  useEffect(() => {
    load();
    return subscribeRealtime((msg) => {
      if (msg.type === 'students:updated') {
        load();
      }
    });
  }, [filterClassId]);

  const openAdd = () => {
    setEditing(null);
    setFullName('');
    setNis('');
    setNisn('');
    setGender('L');
    setClassId(filterClassId || classes[0]?.id || '');
    setFormOpen(true);
  };

  const openEdit = (s: Student) => {
    setEditing(s);
    setFullName(s.fullName);
    setNis(s.nis);
    setNisn(s.nisn);
    setGender(s.gender);
    setClassId(s.classId);
    setFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editing) {
        await apiFetch(`/api/students/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({ fullName, nis, nisn, gender, classId }),
        });
      } else {
        await apiFetch('/api/students', {
          method: 'POST',
          body: JSON.stringify({ fullName, nis, nisn, gender, classId }),
        });
      }
      setFormOpen(false);
      notify('success', 'Data berhasil disimpan');
      await load();
      onRefreshBootstrap();
    } catch (err: any) {
      notify('error', 'Data gagal disimpan', err.message);
    }
  };

  const handleDelete = async (s: Student) => {
    try {
      await apiFetch(`/api/students/${s.id}`, { method: 'DELETE' });
      notify('success', 'Data murid dihapus');
      await load();
      onRefreshBootstrap();
    } catch (err: any) {
      notify('error', 'Gagal menghapus murid', err.message);
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const rows = await parseExcelFile(file);
      const items = rows.map((r) => ({
        nis: String(r.NIS || ''),
        nisn: String(r.NISN || ''),
        fullName: String(r.NAMA_LENGKAP || r['Nama Murid'] || r.NAMA || ''),
        gender: String(r.JK || r['Jenis Kelamin'] || 'L'),
        className: String(r.KELAS || r.Kelas || filterClassId || ''),
      }));
      const res = await apiFetch<{ added: number; errors: string[] }>('/api/students/import', {
        method: 'POST',
        body: JSON.stringify({ items }),
      });
      notify(
        res.errors.length > 0 ? 'warning' : 'success',
        `${res.added} murid berhasil diimpor`,
        res.errors.length > 0 ? `${res.errors.length} baris dilewati (${res.errors[0]})` : undefined
      );
      await load();
      onRefreshBootstrap();
    } catch (err: any) {
      notify('error', 'Impor Excel gagal', err.message);
    }
  };

  const filtered = sortByNameAlpha(
    students.filter(
      (s) =>
        s.fullName.toLowerCase().includes(search.toLowerCase()) ||
        s.nis.includes(search) ||
        s.nisn.includes(search)
    )
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Data Murid</h1>
          <p className="text-xs text-slate-500">
            Kelola daftar murid resmi per kelas. Sistem tidak mengisi data murid fiktif secara otomatis.
          </p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={downloadStudentTemplateXlsx}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Template Excel
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Impor Excel
            </button>
            <input ref={fileRef} type="file" accept=".xlsx,.xls" onChange={handleImport} className="hidden" />
            <button
              type="button"
              onClick={openAdd}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Murid
            </button>
          </div>
        )}
      </div>

      {formOpen && canEdit && (
        <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#0B1F3A]">
            {editing ? 'Edit Data Murid' : 'Tambah Murid Baru'}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <input
              type="text"
              placeholder="Nama lengkap murid *"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg lg:col-span-2"
            />
            <input
              type="text"
              placeholder="NIS"
              value={nis}
              onChange={(e) => setNis(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
            <input
              type="text"
              placeholder="NISN"
              value={nisn}
              onChange={(e) => setNisn(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
            <div className="flex gap-2">
              <select
                value={gender}
                onChange={(e) => setGender(e.target.value as 'L' | 'P')}
                className="px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="L">L</option>
                <option value="P">P</option>
              </select>
              <select
                value={classId}
                onChange={(e) => setClassId(e.target.value)}
                required
                className="flex-1 px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-3.5 py-1.5 text-xs border border-slate-300 rounded-lg cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg cursor-pointer"
            >
              Simpan Murid
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-wrap items-center gap-3">
          {!fixedClassId && (
            <select
              value={filterClassId}
              onChange={(e) => setFilterClassId(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Semua Kelas ({classes.length})</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  Kelas {c.name}
                </option>
              ))}
            </select>
          )}
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama murid, NIS, atau NISN..."
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <span className="text-xs text-slate-500 ml-auto">
            Menampilkan <strong className="font-mono text-slate-900">{filtered.length}</strong> murid
          </span>
        </div>

        {filtered.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm font-semibold text-[#0B1F3A]">Belum ada data murid terdaftar</p>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              {canEdit
                ? 'Klik "Tambah Murid" untuk memasukkan murid satu per satu, atau unduh "Template Excel" lalu impor seluruh daftar murid sekaligus.'
                : 'Administrator belum memasukkan data murid pada kelas ini.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                  <th className="py-2.5 px-4 w-10">No</th>
                  <th className="py-2.5 px-4">NIS</th>
                  <th className="py-2.5 px-4">NISN</th>
                  <th className="py-2.5 px-4">Nama Lengkap Murid</th>
                  <th className="py-2.5 px-4 text-center">JK</th>
                  <th className="py-2.5 px-4">Kelas</th>
                  {canEdit && <th className="py-2.5 px-4 text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody>
                {filtered.map((s, idx) => (
                  <tr key={s.id} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono text-slate-500">{idx + 1}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-700">{s.nis || '—'}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-700">{s.nisn || '—'}</td>
                    <td className="py-2.5 px-4 font-semibold text-slate-900">{s.fullName}</td>
                    <td className="py-2.5 px-4 text-center font-mono">{s.gender}</td>
                    <td className="py-2.5 px-4 font-semibold text-[#0B1F3A]">{s.className}</td>
                    {canEdit && (
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEdit(s)}
                          className="p-1.5 text-slate-500 hover:text-[#0B1F3A] cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(s)}
                          className="p-1.5 text-slate-500 hover:text-red-600 cursor-pointer"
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
    </div>
  );
}

// ==================== 3. DATA KELAS ====================

export function ClassesView({
  classes,
  subjects,
  canEdit,
  onRefreshBootstrap,
}: {
  classes: ClassRoom[];
  subjects: Subject[];
  canEdit: boolean;
  onRefreshBootstrap: () => void;
}) {
  const { notify } = useToast();
  const [name, setName] = useState('');
  const [gradeLevel, setGradeLevel] = useState<'X' | 'XI' | 'XII'>('X');
  const [track, setTrack] = useState('Umum');
  const [adding, setAdding] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/classes', {
        method: 'POST',
        body: JSON.stringify({ name, gradeLevel, track }),
      });
      setName('');
      setAdding(false);
      notify('success', 'Data kelas berhasil disimpan');
      onRefreshBootstrap();
    } catch (err: any) {
      notify('error', 'Gagal menambah kelas', err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Struktur Kelas</h1>
          <p className="text-xs text-slate-500">
            Enam kelas resmi SMAS Kristen Amahai beserta wali kelas, jumlah murid, dan cakupan mata pelajaran.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Tambah Kelas
          </button>
        )}
      </div>

      {adding && canEdit && (
        <form onSubmit={handleCreate} className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-xs text-slate-600 mb-1">Nama Kelas</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Misal: X-3"
              required
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Tingkat</label>
            <select
              value={gradeLevel}
              onChange={(e) => setGradeLevel(e.target.value as any)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="X">X</option>
              <option value="XI">XI</option>
              <option value="XII">XII</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Peminatan / Fase</label>
            <input
              type="text"
              value={track}
              onChange={(e) => setTrack(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg cursor-pointer"
          >
            Simpan
          </button>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {classes.map((c) => {
          const classSubjects = subjects.filter((s) => s.classIds.includes(c.id));
          return (
            <div key={c.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-lg font-bold text-[#0B1F3A]">{c.name}</h2>
                  <p className="text-xs text-slate-500">
                    Tingkat {c.gradeLevel} · {c.track}
                  </p>
                </div>
                <span className="font-mono text-sm font-bold text-[#966B0B]">
                  {c.studentCount ?? 0} murid
                </span>
              </div>
              <div className="text-xs space-y-1.5">
                <p className="text-slate-500">
                  Wali Kelas:{' '}
                  <strong className={c.homeroomTeacherName ? 'text-slate-900' : 'text-amber-700'}>
                    {c.homeroomTeacherName || 'Belum diatur'}
                  </strong>
                </p>
                <p className="text-slate-500">
                  Mata Pelajaran Berlaku:{' '}
                  <strong className="font-mono text-slate-900">{classSubjects.length}</strong>
                </p>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  {classSubjects.map((s) => s.code).join(', ') || 'Belum ada mata pelajaran'}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ==================== 4. MATA PELAJARAN & PEMBAGIAN KELAS ====================

export function SubjectsView({
  subjects,
  classes,
  onRefreshBootstrap,
}: {
  subjects: Subject[];
  classes: ClassRoom[];
  onRefreshBootstrap: () => void;
}) {
  const { notify } = useToast();
  const [adding, setAdding] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Umum');

  const toggleClassForSubject = async (subj: Subject, classId: string) => {
    const exists = subj.classIds.includes(classId);
    const nextClassIds = exists
      ? subj.classIds.filter((c) => c !== classId)
      : [...subj.classIds, classId];
    try {
      await apiFetch(`/api/subjects/${subj.id}`, {
        method: 'PUT',
        body: JSON.stringify({ classIds: nextClassIds }),
      });
      notify('success', 'Pembagian kelas mata pelajaran diperbarui');
      onRefreshBootstrap();
    } catch (err: any) {
      notify('error', 'Gagal memperbarui mata pelajaran', err.message);
    }
  };

  const handleAddSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/subjects', {
        method: 'POST',
        body: JSON.stringify({ code, name, category, classIds: [] }),
      });
      setCode('');
      setName('');
      setAdding(false);
      notify('success', 'Mata pelajaran ditambahkan');
      onRefreshBootstrap();
    } catch (err: any) {
      notify('error', 'Gagal menambah mata pelajaran', err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Mata Pelajaran & Pembagian Kelas</h1>
          <p className="text-xs text-slate-500">
            Centang kelas yang mengampu setiap mata pelajaran. Lengkapi pembagian kelas untuk Kimia, Ekonomi, dan Muatan Lokal sesuai jadwal sekolah.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAdding((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg cursor-pointer self-start"
        >
          <Plus className="w-3.5 h-3.5" />
          Tambah Mapel
        </button>
      </div>

      {adding && (
        <form onSubmit={handleAddSubject} className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-xs text-slate-600 mb-1">Kode *</label>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Misal: PRAK"
              required
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono w-28"
            />
          </div>
          <div className="flex-1 min-w-[220px]">
            <label className="block text-xs text-slate-600 mb-1">Nama Mata Pelajaran *</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Kelompok</label>
            <input
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg w-36"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg cursor-pointer"
          >
            Simpan
          </button>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-700">
                <th className="py-2.5 px-4 text-left w-10">No</th>
                <th className="py-2.5 px-4 text-left">Kode</th>
                <th className="py-2.5 px-4 text-left">Mata Pelajaran</th>
                <th className="py-2.5 px-4 text-left">Status</th>
                {classes.map((c) => (
                  <th key={c.id} className="py-2.5 px-2 text-center font-mono">
                    {c.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {subjects.map((s, idx) => (
                <tr key={s.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="py-2.5 px-4 font-mono text-slate-500">{idx + 1}</td>
                  <td className="py-2.5 px-4 font-mono font-semibold text-[#0B1F3A]">{s.code}</td>
                  <td className="py-2.5 px-4 font-medium text-slate-900">{s.name}</td>
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    {s.classIds.length > 0 ? (
                      <span className="text-emerald-700 font-medium">{s.classIds.length} kelas</span>
                    ) : (
                      <span className="text-amber-700 font-semibold">Belum Diatur</span>
                    )}
                  </td>
                  {classes.map((c) => (
                    <td key={c.id} className="py-2.5 px-2 text-center">
                      <input
                        type="checkbox"
                        checked={s.classIds.includes(c.id)}
                        onChange={() => toggleClassForSubject(s, c.id)}
                        className="w-4 h-4 accent-[#0B1F3A] cursor-pointer"
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ==================== 5. PEMBAGIAN TUGAS GURU ====================

export function AssignmentsView({
  classes,
  subjects,
  onRefreshBootstrap,
}: {
  classes: ClassRoom[];
  subjects: Subject[];
  onRefreshBootstrap: () => void;
}) {
  const { notify } = useToast();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [assignments, setAssignments] = useState<TeachingAssignment[]>([]);
  const [teacherId, setTeacherId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [selectedClasses, setSelectedClasses] = useState<string[]>([]);
  const [filterText, setFilterText] = useState('');

  const load = async () => {
    const [tRes, aRes] = await Promise.all([
      apiFetch<{ teachers: Teacher[] }>('/api/teachers'),
      apiFetch<{ teaching: TeachingAssignment[] }>('/api/assignments'),
    ]);
    setTeachers(sortByNameAlpha(tRes.teachers.filter((t) => t.isActive)));
    setAssignments(aRes.teaching);
  };

  useEffect(() => {
    load();
  }, []);

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teacherId || !subjectId || selectedClasses.length === 0) {
      notify('warning', 'Lengkapi pilihan guru, mata pelajaran, dan kelas');
      return;
    }
    try {
      await apiFetch('/api/assignments', {
        method: 'POST',
        body: JSON.stringify({ teacherId, subjectId, classIds: selectedClasses }),
      });
      setSelectedClasses([]);
      notify('success', 'Pembagian tugas guru berhasil disimpan');
      await load();
      onRefreshBootstrap();
    } catch (err: any) {
      notify('error', 'Gagal menyimpan penugasan', err.message);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiFetch(`/api/assignments/${id}`, { method: 'DELETE' });
      notify('success', 'Penugasan dihapus');
      await load();
      onRefreshBootstrap();
    } catch (err: any) {
      notify('error', 'Gagal menghapus penugasan', err.message);
    }
  };

  const filtered = assignments.filter(
    (a) =>
      (a.teacherName || '').toLowerCase().includes(filterText.toLowerCase()) ||
      (a.subjectName || '').toLowerCase().includes(filterText.toLowerCase()) ||
      (a.className || '').toLowerCase().includes(filterText.toLowerCase())
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-[#0B1F3A]">Pembagian Tugas Mengajar Guru</h1>
        <p className="text-xs text-slate-500">
          Guru hanya diberikan akses input nilai dan CP pada mata pelajaran dan kelas yang terdaftar di bawah ini.
        </p>
      </div>

      <form onSubmit={handleAssign} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h2 className="text-sm font-bold text-[#0B1F3A]">Tambah Penugasan Baru</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Pilih Guru</label>
            <select
              value={teacherId}
              onChange={(e) => setTeacherId(e.target.value)}
              required
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">-- Pilih Guru --</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.fullName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Mata Pelajaran</label>
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              required
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">-- Pilih Mata Pelajaran --</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {!s.isConfigured ? '(Belum diatur kelasnya)' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1.5">Kelas yang Diajar</label>
          <div className="flex flex-wrap gap-2">
            {classes.map((c) => {
              const checked = selectedClasses.includes(c.id);
              return (
                <label
                  key={c.id}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                    checked
                      ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      if (e.target.checked) setSelectedClasses([...selectedClasses, c.id]);
                      else setSelectedClasses(selectedClasses.filter((id) => id !== c.id));
                    }}
                    className="sr-only"
                  />
                  {c.name}
                </label>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg cursor-pointer"
          >
            Simpan Penugasan
          </button>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter berdasarkan nama guru, mapel, atau kelas..."
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg max-w-sm w-full"
          />
          <span className="text-xs text-slate-500">
            Total <strong className="font-mono text-slate-900">{filtered.length}</strong> penugasan aktif
          </span>
        </div>
        <div className="overflow-x-auto max-h-[460px]">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                <th className="py-2.5 px-4">Kelas</th>
                <th className="py-2.5 px-4">Mata Pelajaran</th>
                <th className="py-2.5 px-4">Guru Pengampu</th>
                <th className="py-2.5 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((a) => (
                <tr key={a.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="py-2.5 px-4 font-bold text-[#0B1F3A]">{a.className}</td>
                  <td className="py-2.5 px-4 font-medium text-slate-900">{a.subjectName}</td>
                  <td className="py-2.5 px-4 text-slate-700">{a.teacherName}</td>
                  <td className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => handleDelete(a.id)}
                      className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                      title="Hapus Penugasan"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ==================== 6. PENGATURAN WALI KELAS ====================

export function HomeroomConfigView({
  classes,
  onRefreshBootstrap,
}: {
  classes: ClassRoom[];
  onRefreshBootstrap: () => void;
}) {
  const { notify } = useToast();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [homerooms, setHomerooms] = useState<HomeroomAssignment[]>([]);

  const load = async () => {
    const [tRes, aRes] = await Promise.all([
      apiFetch<{ teachers: Teacher[] }>('/api/teachers'),
      apiFetch<{ homerooms: HomeroomAssignment[] }>('/api/assignments'),
    ]);
    setTeachers(sortByNameAlpha(tRes.teachers.filter((t) => t.isActive)));
    setHomerooms(aRes.homerooms);
  };

  useEffect(() => {
    load();
  }, []);

  const handleSetHomeroom = async (classId: string, teacherId: string) => {
    try {
      await apiFetch('/api/homerooms', {
        method: 'PUT',
        body: JSON.stringify({ classId, teacherId: teacherId || null }),
      });
      notify('success', 'Data wali kelas diperbarui');
      await load();
      onRefreshBootstrap();
    } catch (err: any) {
      notify('error', 'Gagal memperbarui wali kelas', err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-[#0B1F3A]">Pengaturan Wali Kelas</h1>
        <p className="text-xs text-slate-500">
          Tetapkan guru wali kelas untuk masing-masing kelas. Wali kelas hanya memiliki akses pemantauan, leger, dan rapor pada kelas tanggung jawabnya.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
              <th className="py-3 px-4">Kelas</th>
              <th className="py-3 px-4">Tingkat / Jurusan</th>
              <th className="py-3 px-4">Wali Kelas Aktif</th>
            </tr>
          </thead>
          <tbody>
            {classes.map((c) => {
              const hr = homerooms.find((h) => h.classId === c.id);
              return (
                <tr key={c.id} className="border-b border-slate-100">
                  <td className="py-3 px-4 font-bold text-[#0B1F3A] text-sm">{c.name}</td>
                  <td className="py-3 px-4 text-slate-600">
                    Tingkat {c.gradeLevel} · {c.track}
                  </td>
                  <td className="py-3 px-4">
                    <select
                      value={hr?.teacherId || ''}
                      onChange={(e) => handleSetHomeroom(c.id, e.target.value)}
                      className="w-full max-w-md px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">-- Belum Diatur --</option>
                      {teachers.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.fullName}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ==================== 7. MANAJEMEN AKUN & GENERATE OTOMATIS ====================

export function AccountsView({ school }: { school: SchoolSettings }) {
  const { notify } = useToast();
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [generatedCreds, setGeneratedCreds] = useState<
    Array<{ fullName: string; username: string; initialPassword: string; role: string; position: string }>
  >([]);
  const [adding, setAdding] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('guru');
  const [newTeacherId, setNewTeacherId] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const load = async () => {
    const [uRes, tRes] = await Promise.all([
      apiFetch<{ users: UserAccount[] }>('/api/users'),
      apiFetch<{ teachers: Teacher[] }>('/api/teachers'),
    ]);
    setUsers(uRes.users);
    setTeachers(tRes.teachers);
  };

  useEffect(() => {
    load();
  }, []);

  const handleAutoGenerate = async () => {
    try {
      const res = await apiFetch<{ generated: any[] }>('/api/users/auto-generate', {
        method: 'POST',
      });
      if (res.generated.length === 0) {
        notify('info', 'Semua guru aktif sudah memiliki akun');
        return;
      }
      setGeneratedCreds(res.generated);
      notify(
        'success',
        `${res.generated.length} akun guru otomatis dibuat`,
        'Segera cetak daftar akun PDF karena password awal hanya ditampilkan sekali.'
      );
      await load();
    } catch (err: any) {
      notify('error', 'Gagal membuat akun otomatis', err.message);
    }
  };

  const handleRandomizeAllTeacherPasswords = async () => {
    try {
      const res = await apiFetch<{ generated: any[] }>('/api/users/randomize-teacher-passwords', {
        method: 'POST',
      });
      if (res.generated.length === 0) {
        notify('info', 'Belum ada akun guru yang aktif');
        return;
      }
      setGeneratedCreds(res.generated);
      notify(
        'success',
        `Sandi acak baru dibuat untuk ${res.generated.length} akun guru`,
        'Simpan atau cetak daftar kredensial PDF sebelum menutup panel.'
      );
      await load();
    } catch (err: any) {
      notify('error', 'Gagal mengacak sandi guru', err.message);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ username: string; initialPassword: string }>('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername,
          fullName: newFullName,
          role: newRole,
          teacherId: newTeacherId || null,
          password: newPassword || undefined,
        }),
      });
      setGeneratedCreds([
        {
          fullName: newFullName,
          username: res.username,
          initialPassword: res.initialPassword,
          role: newRole,
          position: newRole,
        },
      ]);
      setAdding(false);
      setNewUsername('');
      setNewFullName('');
      setNewPassword('');
      setNewTeacherId('');
      notify('success', 'Akun berhasil ditambahkan');
      await load();
    } catch (err: any) {
      notify('error', 'Gagal membuat akun', err.message);
    }
  };

  const handleResetPassword = async (u: UserAccount) => {
    try {
      const res = await apiFetch<{ username: string; newPassword: string }>(
        `/api/users/${u.id}/reset-password`,
        { method: 'POST' }
      );
      setGeneratedCreds([
        {
          fullName: u.fullName,
          username: res.username,
          initialPassword: res.newPassword,
          role: u.role,
          position: u.position || u.role,
        },
      ]);
      notify('success', `Password ${u.username} berhasil direset`, 'Pengguna wajib mengganti password saat login berikutnya.');
      await load();
    } catch (err: any) {
      notify('error', 'Gagal mereset password', err.message);
    }
  };

  const handleToggleActive = async (u: UserAccount) => {
    try {
      await apiFetch(`/api/users/${u.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !u.isActive }),
      });
      notify('success', u.isActive ? 'Akun dinonaktifkan' : 'Akun diaktifkan kembali');
      await load();
    } catch (err: any) {
      notify('error', 'Gagal mengubah status akun', err.message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Manajemen Akun & Pembuatan Akun Otomatis</h1>
          <p className="text-xs text-slate-500">
            Seluruh password disimpan dengan enkripsi hashing yang aman (tidak pernah dalam teks biasa).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleAutoGenerate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#C69214] hover:bg-[#B4820E] text-[#071426] rounded-lg cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Buat Akun Guru Otomatis
          </button>
          <button
            type="button"
            onClick={handleRandomizeAllTeacherPasswords}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0B1F3A] bg-[#FBF3DF] hover:bg-[#F3E2B6] border border-[#C69214]/40 rounded-lg cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Acak Ulang Sandi Guru
          </button>
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Tambah Akun
          </button>
          <button
            type="button"
            onClick={() => downloadAccountsPdf(school, users)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Cetak Daftar Akun PDF
          </button>
        </div>
      </div>

      {/* One-time generated credentials box */}
      {generatedCreds.length > 0 && (
        <div className="bg-[#FDF9EF] border border-[#C69214]/50 rounded-xl p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-[#0B1F3A]">
              <AlertTriangle className="w-4 h-4 text-[#966B0B]" />
              Kredensial Awal (Simpan atau Cetak Sekarang — Tidak Ditampilkan Lagi)
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => downloadAccountsPdf(school, generatedCreds)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Cetak PDF Kredensial Ini
              </button>
              <button
                type="button"
                onClick={() => setGeneratedCreds([])}
                className="px-3 py-1.5 text-xs text-slate-600 border border-slate-300 bg-white rounded-lg cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
          <div className="overflow-x-auto max-h-60 bg-white rounded-lg border border-slate-200">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-slate-600">
                  <th className="py-2 px-3">Nama Lengkap</th>
                  <th className="py-2 px-3">Username</th>
                  <th className="py-2 px-3">Password Awal</th>
                  <th className="py-2 px-3">Peran</th>
                </tr>
              </thead>
              <tbody>
                {generatedCreds.map((c, idx) => (
                  <tr key={idx} className="border-b border-slate-100">
                    <td className="py-2 px-3 font-medium text-slate-900">{c.fullName}</td>
                    <td className="py-2 px-3 font-mono font-bold text-[#0B1F3A]">{c.username}</td>
                    <td className="py-2 px-3 font-mono font-bold text-emerald-700">{c.initialPassword}</td>
                    <td className="py-2 px-3 uppercase text-slate-600">{c.role}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {adding && (
        <form onSubmit={handleCreateUser} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#0B1F3A]">Tambah Akun Pengguna Baru</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <select
              value={newTeacherId}
              onChange={(e) => {
                const tid = e.target.value;
                setNewTeacherId(tid);
                const t = teachers.find((x) => x.id === tid);
                if (t) setNewFullName(t.fullName);
              }}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">-- Tautkan ke Guru (Opsional) --</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.fullName}
                </option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Nama lengkap *"
              value={newFullName}
              onChange={(e) => setNewFullName(e.target.value)}
              required
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Username *"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              required
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as UserRole)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="guru">Guru Mata Pelajaran</option>
              <option value="wali_kelas">Wali Kelas</option>
              <option value="kepala_sekolah">Kepala Sekolah</option>
              <option value="admin">Administrator</option>
            </select>
            <input
              type="text"
              placeholder="Password awal (kosong = acak)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="px-3.5 py-1.5 text-xs border border-slate-300 rounded-lg cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] rounded-lg cursor-pointer"
            >
              Buat Akun
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                <th className="py-2.5 px-4">Nama Lengkap</th>
                <th className="py-2.5 px-4">Username</th>
                <th className="py-2.5 px-4">Peran</th>
                <th className="py-2.5 px-4">Mapel & Kelas Diampu</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="py-2.5 px-4 font-semibold text-[#0B1F3A]">{u.fullName}</td>
                  <td className="py-2.5 px-4 font-mono">{u.username}</td>
                  <td className="py-2.5 px-4 uppercase font-medium text-slate-700">
                    {u.role.replace('_', ' ')}
                    {u.homeroomClassName && (
                      <span className="block normal-case text-[11px] text-[#966B0B]">
                        Wali Kelas {u.homeroomClassName}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-slate-600 max-w-xs">
                    {u.subjects && u.subjects.length > 0 ? (
                      <>
                        <div className="font-medium text-slate-800">{u.subjects.join(', ')}</div>
                        <div className="text-[11px] text-slate-500">{u.classes?.join(', ')}</div>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="py-2.5 px-4">
                    <span className={u.isActive ? 'text-emerald-700 font-semibold' : 'text-red-600 font-semibold'}>
                      {u.isActive ? 'Aktif' : 'Nonaktif'}
                    </span>
                    {u.mustChangePassword && (
                      <div className="text-[10px] text-amber-700">Wajib ganti password</div>
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleResetPassword(u)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-700 border border-slate-200 rounded hover:bg-slate-100 mr-1.5 cursor-pointer"
                      title="Reset Password"
                    >
                      <KeyRound className="w-3 h-3" />
                      Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleActive(u)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-700 border border-slate-200 rounded hover:bg-slate-100 cursor-pointer"
                    >
                      <Power className="w-3 h-3" />
                      {u.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
