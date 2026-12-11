import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Lock, User, ShieldCheck, KeyRound, X } from 'lucide-react';
import { motion } from 'motion/react';
import { AuthUser, SchoolSettings } from '../types/academic';
import { apiFetch, setAuthToken } from '../lib/api';
import { SchoolLogo } from './SchoolLogo';
import campusHeroImg from '../assets/images/school_campus_hero_1796972274408.jpg';

const CAMPUS_HERO = campusHeroImg;

interface LoginViewProps {
  school: SchoolSettings | null;
  activeYearName?: string;
  activeSemesterName?: string;
  onSuccess: (user: AuthUser) => void;
  onBackToPortal?: () => void;
}

interface LoginModalProps {
  school: SchoolSettings | null;
  activeYearName?: string;
  activeSemesterName?: string;
  onSuccess: (user: AuthUser) => void;
  onClose: () => void;
}

export function LoginModal({
  school,
  activeYearName,
  activeSemesterName,
  onSuccess,
  onClose,
}: LoginModalProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [heroError, setHeroError] = useState(false);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setAuthToken(data.token);
      onSuccess(data.user);
    } catch (err: any) {
      setError(err.message || 'Gagal masuk. Periksa username dan password Anda.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="login-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-[#071426]/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2, ease: 'easeOut' }}
        className="relative w-full max-w-[820px] bg-white rounded-2xl shadow-2xl border border-slate-200/80 overflow-hidden grid grid-cols-1 md:grid-cols-12 my-auto"
      >
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup jendela masuk SIAKAD"
          className="absolute top-3.5 right-3.5 z-20 p-2 rounded-lg text-slate-500 hover:text-[#0B1F3A] hover:bg-slate-100 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Left Institutional Navy Brand Panel */}
        <div className="relative md:col-span-5 bg-[#0B1F3A] text-white p-6 sm:p-7 flex flex-col justify-between overflow-hidden">
          {!heroError && (
            <img
              src={CAMPUS_HERO}
              alt="SMAS Kristen Amahai"
              referrerPolicy="no-referrer"
              onError={() => setHeroError(true)}
              className="absolute inset-0 w-full h-full object-cover opacity-35"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-b from-[#071426]/90 via-[#0B1F3A]/85 to-[#071426]/95" />

          <div className="relative z-10 flex items-center gap-3">
            <SchoolLogo src={school?.logoUrl} size="md" className="border-[#C69214]/70 shrink-0" />
            <div className="min-w-0">
              <p className="text-[11px] text-[#E6C36A] font-medium truncate">
                {school?.location || 'Amahai, Maluku Tengah'}
              </p>
              <p className="text-sm font-serif font-bold text-white truncate">
                {school?.schoolName || 'SMAS KRISTEN AMAHAI'}
              </p>
            </div>
          </div>

          <div className="relative z-10 my-6 md:my-0 space-y-3">
            <div className="h-0.5 w-10 bg-[#C69214]" />
            <h2 className="text-xl font-serif font-bold leading-snug text-white">
              Portal Sistem Informasi Akademik
            </h2>
            <p className="text-xs text-slate-300 leading-relaxed">
              Kelola penilaian Formatif, Sumatif, dan SAS, Capaian Pembelajaran, deskripsi rapor otomatis, leger resmi, serta sinkronisasi Google Sheets.
            </p>
          </div>

          <div className="relative z-10 pt-4 border-t border-white/15 space-y-1.5 text-[11px] text-slate-300">
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Tahun Pelajaran</span>
              <span className="font-mono font-semibold text-white">
                {activeYearName || '2025/2026'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Semester Aktif</span>
              <span className="font-semibold text-[#E6C36A]">
                {activeSemesterName || 'Ganjil'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Kepala Sekolah</span>
              <span className="font-medium text-white text-right truncate">
                {school?.principalName || 'JACOBA N. PASANEA, S.Pd.,Gr'}
              </span>
            </div>
          </div>
        </div>

        {/* Right Form Column */}
        <div className="md:col-span-7 p-6 sm:p-8 bg-white">
          <div className="mb-6 pr-8">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#966B0B]">
              Autentikasi Akun
            </p>
            <h3 id="login-modal-title" className="text-xl font-serif font-bold text-[#0B1F3A] mt-0.5">
              Masuk ke Akun SIAKAD
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Gunakan akun resmi Administrator, Kepala Sekolah, Guru Mapel, atau Wali Kelas.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {error}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Username
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Masukkan username"
                  autoComplete="username"
                  autoFocus
                  required
                  className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]/20 focus:border-[#0B1F3A]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan password"
                  autoComplete="current-password"
                  required
                  className="w-full pl-10 pr-11 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]/20 focus:border-[#0B1F3A]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                  aria-label="Tampilkan atau sembunyikan password"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="submit"
                disabled={loading}
                className="flex-1 py-2.5 px-4 bg-[#0B1F3A] hover:bg-[#132C4E] disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                {loading ? 'Memverifikasi akun...' : 'Masuk ke Sistem'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="py-2.5 px-4 border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                Batal
              </button>
            </div>
          </form>

          <div className="mt-6 pt-4 border-t border-slate-200 space-y-2 text-[11px] text-slate-600">
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-3.5 h-3.5 text-[#C69214] shrink-0 mt-0.5" />
              <p>Akses otomatis menyesuaikan hak akses resmi tiap peran sekolah.</p>
            </div>
            <div className="flex items-start gap-2">
              <KeyRound className="w-3.5 h-3.5 text-[#0B1F3A] shrink-0 mt-0.5" />
              <p>
                Akun awal Admin: username{' '}
                <span className="font-mono font-semibold text-slate-900">admin</span> · password{' '}
                <span className="font-mono font-semibold text-slate-900">123</span>.
              </p>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

export function LoginView({
  school,
  activeYearName,
  activeSemesterName,
  onSuccess,
  onBackToPortal,
}: LoginViewProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [heroError, setHeroError] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setAuthToken(data.token);
      onSuccess(data.user);
    } catch (err: any) {
      setError(err.message || 'Gagal masuk. Periksa username dan password Anda.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-[#F8FAFC]">
      {/* Left Institutional Visual Column */}
      <div className="relative lg:col-span-7 bg-[#0B1F3A] text-white flex flex-col justify-between overflow-hidden min-h-[280px] lg:min-h-screen">
        {!heroError && (
          <img
            src={CAMPUS_HERO}
            alt="Lingkungan SMAS Kristen Amahai, Maluku Tengah"
            referrerPolicy="no-referrer"
            onError={() => setHeroError(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-55"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#071426]/95 via-[#0B1F3A]/75 to-[#0B1F3A]/60" />

        <div className="relative z-10 p-8 lg:p-12 flex items-center gap-4">
          <SchoolLogo src={school?.logoUrl} size="lg" className="border-[#C69214]/60 shadow-md" />
          <div>
            <p className="text-xs font-medium tracking-wider text-[#E6C36A]">
              {school?.location || 'Amahai, Maluku Tengah, Maluku'}
            </p>
            <h2 className="text-xl lg:text-2xl font-serif font-bold tracking-tight text-white">
              {school?.schoolName || 'SMAS KRISTEN AMAHAI'}
            </h2>
          </div>
        </div>

        <div className="relative z-10 p-8 lg:p-12 max-w-2xl">
          <div className="h-0.5 w-16 bg-[#C69214] mb-5" />
          <h1 className="text-3xl lg:text-4xl font-serif font-bold leading-tight text-white">
            {school?.appName || 'SISTEM INFORMASI AKADEMIK SMAS KRISTEN AMAHAI'}
          </h1>
          <p className="mt-4 text-sm lg:text-base text-slate-200 leading-relaxed max-w-xl">
            Platform digital terpadu untuk pengelolaan penilaian Formatif, Sumatif, dan SAS, pemetaan
            Capaian Pembelajaran, penyusunan deskripsi rapor otomatis, leger, peringkat kelas, serta
            pencetakan dokumen akademik resmi sekolah.
          </p>

          <div className="mt-8 pt-6 border-t border-white/15 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs text-slate-300">
            <div>
              <p className="text-slate-400">Kepala Sekolah</p>
              <p className="font-semibold text-white mt-0.5">
                {school?.principalName || 'JACOBA N. PASANEA, S.Pd.,Gr'}
              </p>
            </div>
            <div>
              <p className="text-slate-400">Tahun Pelajaran Aktif</p>
              <p className="font-semibold text-white mt-0.5 font-mono tabular-nums">
                {activeYearName || '2025/2026'}
              </p>
            </div>
            <div>
              <p className="text-slate-400">Semester Aktif</p>
              <p className="font-semibold text-white mt-0.5">
                Semester {activeSemesterName || 'Ganjil'}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Right Authentication Form Column */}
      <div className="lg:col-span-5 flex items-center justify-center p-6 sm:p-10 lg:p-14 bg-white">
        <div className="w-full max-w-md">
          {onBackToPortal && (
            <button
              type="button"
              onClick={onBackToPortal}
              className="mb-6 inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B1F3A] hover:text-[#966B0B] transition-colors cursor-pointer"
            >
              ← Kembali ke Jadwal & Input Jurnal
            </button>
          )}
          <div className="flex items-center gap-3.5 mb-8">
            <SchoolLogo src={school?.logoUrl} size="md" />
            <div>
              <p className="text-xs text-slate-500">Portal Autentikasi Sekolah</p>
              <p className="text-base font-semibold text-[#0B1F3A]">Masuk ke Akun SIAKAD</p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            {error && (
              <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                {error}
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Username
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Masukkan username"
                  autoComplete="username"
                  required
                  className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]/20 focus:border-[#0B1F3A]"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan password"
                  autoComplete="current-password"
                  required
                  className="w-full pl-10 pr-11 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]/20 focus:border-[#0B1F3A]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                  aria-label="Tampilkan atau sembunyikan password"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 bg-[#0B1F3A] hover:bg-[#132C4E] disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
            >
              {loading ? 'Memverifikasi akun...' : 'Masuk ke Sistem'}
            </button>
          </form>

          <div className="mt-8 pt-6 border-t border-slate-200 space-y-2.5 text-xs text-slate-600">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#C69214] shrink-0 mt-0.5" />
              <p>
                Akses dibatasi sesuai peran resmi (Administrator, Kepala Sekolah, Guru Mata
                Pelajaran, dan Wali Kelas).
              </p>
            </div>
            <div className="flex items-start gap-2.5">
              <KeyRound className="w-4 h-4 text-[#0B1F3A] shrink-0 mt-0.5" />
              <p>
                Akun awal Administrator: username <span className="font-mono font-semibold text-slate-900">admin</span> · password awal <span className="font-mono font-semibold text-slate-900">123</span> (wajib diganti saat login pertama).
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

interface ForcePasswordModalProps {
  user: AuthUser;
  onCompleted: (updatedUser: AuthUser) => void;
  onLogout: () => void;
}

export function ForcePasswordModal({
  user,
  onCompleted,
  onLogout,
}: ForcePasswordModalProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (newPassword.length < 6) {
      setError('Password baru minimal harus terdiri dari 6 karakter.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Konfirmasi password baru tidak cocok.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ user: AuthUser }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      onCompleted(res.user);
    } catch (err: any) {
      setError(err.message || 'Gagal memperbarui password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B1F3A] flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-7 shadow-xl">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-lg bg-[#FBF3DF] text-[#966B0B] flex items-center justify-center">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-[#0B1F3A]">Wajib Ganti Password Awal</h2>
            <p className="text-xs text-slate-500">
              {user.fullName} ({user.username})
            </p>
          </div>
        </div>

        <p className="text-sm text-slate-600 mb-5 leading-relaxed">
          Demi keamanan data akademik sekolah, Anda wajib mengganti password awal sebelum mengakses
          sistem untuk pertama kali.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Password Awal / Saat Ini
            </label>
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B1F3A]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Password Baru (minimal 6 karakter)
            </label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              minLength={6}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B1F3A]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Konfirmasi Password Baru
            </label>
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              minLength={6}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B1F3A]"
            />
          </div>

          <div className="flex items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={onLogout}
              className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-300 rounded-lg cursor-pointer"
            >
              Keluar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#132C4E] rounded-lg disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Menyimpan...' : 'Simpan Password Baru'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
