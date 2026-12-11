import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  GraduationCap,
  School,
  BookOpen,
  Briefcase,
  UserCheck,
  KeyRound,
  ClipboardList,
  Target,
  SlidersHorizontal,
  Activity,
  BarChart3,
  FileSpreadsheet,
  Trophy,
  Award,
  FileText,
  Calendar,
  CalendarClock,
  Table2,
  HardDriveDownload,
  History,
  Settings,
  LogOut,
  Menu,
  X,
  UserCircle,
  Printer,
  BookOpenCheck,
} from 'lucide-react';
import {
  AcademicYear,
  AuthUser,
  ClassRoom,
  PredicateRule,
  SchoolSettings,
  Semester,
  Subject,
  UserRole,
} from './types/academic';
import { apiFetch, setAuthToken } from './lib/api';
import {
  connectRealtime,
  disconnectRealtime,
  sendActiveModule,
  subscribeRealtime,
} from './lib/realtime';
import { ToastProvider, useToast } from './components/ToastContext';
import { SchoolLogo } from './components/SchoolLogo';
import { ForcePasswordModal, LoginModal } from './components/LoginView';
import { DashboardsView } from './components/DashboardsView';
import { IntegratedGradingView } from './components/IntegratedGradingView';
import {
  AccountsView,
  AssignmentsView,
  ClassesView,
  HomeroomConfigView,
  StudentsView,
  SubjectsView,
  TeachersView,
} from './components/MasterDataViews';
import {
  AcademicPeriodView,
  KktpPredicatesView,
  ProfileView,
  SchoolSettingsView,
} from './components/AcademicConfigViews';
import {
  CertificatesView,
  LegerView,
  MonitoringView,
  RankingsView,
  RaporCenterView,
} from './components/ReportsAndLegerViews';
import {
  ActivityLogsView,
  BackupView,
  GoogleSheetsView,
} from './components/SystemToolsViews';
import { ScheduleJournalPortal } from './components/ScheduleJournalPortal';
import { JournalMonitoringView } from './components/JournalMonitoringView';

interface BootstrapData {
  user: AuthUser;
  settings: SchoolSettings;
  academicYears: AcademicYear[];
  semesters: Semester[];
  classes: ClassRoom[];
  subjects: Subject[];
  predicates: PredicateRule[];
}

interface MenuItem {
  key: string;
  label: string;
  icon: React.ReactNode;
  group?: string;
}

function SiakadApp() {
  const { notify } = useToast();

  // Public school branding before login
  const [publicInfo, setPublicInfo] = useState<{
    settings: SchoolSettings | null;
    activeYear: { name: string } | null;
    activeSemester: { name: string } | null;
  }>({ settings: null, activeYear: null, activeSemester: null });

  const [user, setUser] = useState<AuthUser | null>(null);
  const [showLogin, setShowLogin] = useState<boolean>(false);
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [activePersona, setActivePersona] = useState<UserRole>('admin');
  const [activeMenu, setActiveMenu] = useState<string>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const loadPublicSchool = useCallback(async () => {
    try {
      const res = await apiFetch<any>('/api/public/school');
      setPublicInfo(res);
    } catch {
      // ignore initial offline error
    }
  }, []);

  const loadBootstrap = useCallback(async () => {
    try {
      const data = await apiFetch<BootstrapData>('/api/bootstrap');
      setBootstrap(data);
      setUser(data.user);
    } catch (err: any) {
      if (err.status === 401) {
        setAuthToken(null);
        setUser(null);
        setBootstrap(null);
      }
    }
  }, []);

  useEffect(() => {
    loadPublicSchool();
  }, [loadPublicSchool]);

  // Real-time WebSocket lifecycle tied to authenticated session
  useEffect(() => {
    if (!user || user.mustChangePassword) {
      disconnectRealtime();
      return;
    }
    connectRealtime(activeMenu);
    const unsub = subscribeRealtime((msg) => {
      if (
        msg.type === 'bootstrap:updated' ||
        msg.type === 'teachers:updated' ||
        msg.type === 'students:updated'
      ) {
        loadBootstrap();
      } else if (msg.type === 'semester:updated') {
        loadBootstrap();
        if (msg.actorId !== user.id && msg.payload) {
          notify(
            msg.payload.isGradingOpen ? 'info' : 'warning',
            msg.payload.isGradingOpen
              ? 'Periode penilaian dibuka'
              : 'Periode penilaian ditutup',
            'Status periode penilaian diperbarui secara real-time oleh Administrator.'
          );
        }
      }
    });
    return () => {
      unsub();
    };
  }, [user?.id, user?.mustChangePassword, loadBootstrap, notify]);

  useEffect(() => {
    if (user && !user.mustChangePassword) {
      sendActiveModule(activeMenu);
    }
  }, [activeMenu, user]);

  useEffect(() => {
    return () => {
      disconnectRealtime();
    };
  }, []);

  const handleLoginSuccess = async (loggedInUser: AuthUser) => {
    setUser(loggedInUser);
    setShowLogin(false);
    setActivePersona(loggedInUser.role);
    setActiveMenu('dashboard');
    await loadBootstrap();
    notify('success', 'Berhasil masuk', `Selamat datang, ${loggedInUser.fullName}`);
  };

  const handleLogout = async () => {
    disconnectRealtime();
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setShowLogin(false);
    setBootstrap(null);
    setActiveMenu('dashboard');
    await loadPublicSchool();
  };

  // Build role-specific menus matching Sections 12, 13, 14, and 24
  const menuItems: MenuItem[] = useMemo(() => {
    if (activePersona === 'admin') {
      return [
        { key: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" />, group: 'Utama' },
        { key: 'jadwal_jurnal', label: 'Jadwal & Jurnal', icon: <Calendar className="w-4 h-4" />, group: 'Utama' },
        { key: 'teachers', label: 'Data Guru', icon: <Users className="w-4 h-4" />, group: 'Data Induk' },
        { key: 'students', label: 'Data Murid', icon: <GraduationCap className="w-4 h-4" />, group: 'Data Induk' },
        { key: 'classes', label: 'Data Kelas', icon: <School className="w-4 h-4" />, group: 'Data Induk' },
        { key: 'subjects', label: 'Mata Pelajaran', icon: <BookOpen className="w-4 h-4" />, group: 'Data Induk' },
        { key: 'assignments', label: 'Pembagian Tugas Guru', icon: <Briefcase className="w-4 h-4" />, group: 'Data Induk' },
        { key: 'homerooms', label: 'Wali Kelas', icon: <UserCheck className="w-4 h-4" />, group: 'Data Induk' },
        { key: 'accounts', label: 'Manajemen Akun', icon: <KeyRound className="w-4 h-4" />, group: 'Data Induk' },
        { key: 'grading', label: 'Sistem Penilaian', icon: <ClipboardList className="w-4 h-4" />, group: 'Penilaian & CP' },
        { key: 'cp', label: 'Capaian Pembelajaran', icon: <Target className="w-4 h-4" />, group: 'Penilaian & CP' },
        { key: 'kktp', label: 'Pengaturan Bobot & KKTP', icon: <SlidersHorizontal className="w-4 h-4" />, group: 'Penilaian & CP' },
        { key: 'monitoring', label: 'Monitoring Nilai', icon: <Activity className="w-4 h-4" />, group: 'Laporan & Hasil' },
        { key: 'journal_monitoring', label: 'Monitoring Jurnal Guru', icon: <BookOpenCheck className="w-4 h-4" />, group: 'Laporan & Hasil' },
        { key: 'rekap', label: 'Rekap Nilai', icon: <BarChart3 className="w-4 h-4" />, group: 'Laporan & Hasil' },
        { key: 'leger', label: 'Leger', icon: <FileSpreadsheet className="w-4 h-4" />, group: 'Laporan & Hasil' },
        { key: 'rankings', label: 'Peringkat', icon: <Trophy className="w-4 h-4" />, group: 'Laporan & Hasil' },
        { key: 'certificates', label: 'Sertifikat', icon: <Award className="w-4 h-4" />, group: 'Laporan & Hasil' },
        { key: 'rapor', label: 'Rapor', icon: <FileText className="w-4 h-4" />, group: 'Laporan & Hasil' },
        { key: 'years', label: 'Tahun Pelajaran', icon: <Calendar className="w-4 h-4" />, group: 'Sistem' },
        { key: 'semesters', label: 'Semester', icon: <CalendarClock className="w-4 h-4" />, group: 'Sistem' },
        { key: 'sheets', label: 'Google Sheets', icon: <Table2 className="w-4 h-4" />, group: 'Sistem' },
        { key: 'backup', label: 'Backup Data', icon: <HardDriveDownload className="w-4 h-4" />, group: 'Sistem' },
        { key: 'logs', label: 'Log Aktivitas', icon: <History className="w-4 h-4" />, group: 'Sistem' },
        { key: 'settings', label: 'Pengaturan Sekolah', icon: <Settings className="w-4 h-4" />, group: 'Sistem' },
      ];
    }

    if (activePersona === 'kepala_sekolah') {
      return [
        { key: 'dashboard', label: 'Dashboard Akademik', icon: <LayoutDashboard className="w-4 h-4" /> },
        { key: 'jadwal_jurnal', label: 'Jadwal & Jurnal', icon: <Calendar className="w-4 h-4" /> },
        { key: 'journal_monitoring', label: 'Monitoring Jurnal Guru', icon: <BookOpenCheck className="w-4 h-4" /> },
        { key: 'monitoring', label: 'Monitoring Penilaian', icon: <Activity className="w-4 h-4" /> },
        { key: 'rekap', label: 'Rekap Nilai', icon: <BarChart3 className="w-4 h-4" /> },
        { key: 'leger', label: 'Leger Kelas', icon: <FileSpreadsheet className="w-4 h-4" /> },
        { key: 'rankings', label: 'Peringkat', icon: <Trophy className="w-4 h-4" /> },
        { key: 'rapor', label: 'Laporan Rapor', icon: <FileText className="w-4 h-4" /> },
        { key: 'classes', label: 'Data Kelas', icon: <School className="w-4 h-4" /> },
        { key: 'profile', label: 'Profil', icon: <UserCircle className="w-4 h-4" /> },
      ];
    }

    if (activePersona === 'wali_kelas') {
      return [
        { key: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
        { key: 'jadwal_jurnal', label: 'Jadwal & Jurnal', icon: <Calendar className="w-4 h-4" /> },
        { key: 'journal_monitoring', label: 'Monitoring Jurnal Kelas', icon: <BookOpenCheck className="w-4 h-4" /> },
        { key: 'students', label: 'Data Murid', icon: <GraduationCap className="w-4 h-4" /> },
        { key: 'rekap', label: 'Rekap Nilai Semua Mapel', icon: <BarChart3 className="w-4 h-4" /> },
        { key: 'monitoring', label: 'Monitoring Penilaian', icon: <Activity className="w-4 h-4" /> },
        { key: 'descriptions', label: 'Deskripsi Rapor', icon: <FileText className="w-4 h-4" /> },
        { key: 'ketuntasan', label: 'Ketuntasan', icon: <SlidersHorizontal className="w-4 h-4" /> },
        { key: 'rankings', label: 'Peringkat', icon: <Trophy className="w-4 h-4" /> },
        { key: 'leger', label: 'Leger', icon: <FileSpreadsheet className="w-4 h-4" /> },
        { key: 'rapor', label: 'Cetak Rapor', icon: <Printer className="w-4 h-4" /> },
        { key: 'profile', label: 'Profil', icon: <UserCircle className="w-4 h-4" /> },
      ];
    }

    // Guru Mata Pelajaran (Section 12)
    return [
      { key: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
      { key: 'jadwal_jurnal', label: 'Jadwal & Jurnal', icon: <Calendar className="w-4 h-4" /> },
      { key: 'journal_monitoring', label: 'Monitoring Jurnal Saya', icon: <BookOpenCheck className="w-4 h-4" /> },
      { key: 'classes', label: 'Data Kelas', icon: <School className="w-4 h-4" /> },
      { key: 'grading', label: 'Input & Pengelolaan Nilai', icon: <ClipboardList className="w-4 h-4" /> },
      { key: 'cp', label: 'Capaian Pembelajaran', icon: <Target className="w-4 h-4" /> },
      { key: 'descriptions', label: 'Deskripsi Rapor', icon: <FileText className="w-4 h-4" /> },
      { key: 'rekap', label: 'Rekap Nilai', icon: <BarChart3 className="w-4 h-4" /> },
      { key: 'print', label: 'Cetak Nilai', icon: <Printer className="w-4 h-4" /> },
      { key: 'profile', label: 'Profil', icon: <UserCircle className="w-4 h-4" /> },
    ];
  }, [activePersona]);

  // Not authenticated -> Initial landing shows homepage with Jadwal, Statistik Kelas, Kehadiran & Input Jurnal + Login Modal Overlay Popup
  if (!user) {
    return (
      <>
        <ScheduleJournalPortal
          mode="public"
          schoolOverride={publicInfo.settings}
          onOpenLogin={() => setShowLogin(true)}
        />
        {showLogin && (
          <LoginModal
            school={publicInfo.settings}
            activeYearName={publicInfo.activeYear?.name}
            activeSemesterName={publicInfo.activeSemester?.name}
            onSuccess={handleLoginSuccess}
            onClose={() => setShowLogin(false)}
          />
        )}
      </>
    );
  }

  // Mandatory first-login password change
  if (user.mustChangePassword) {
    return (
      <ForcePasswordModal
        user={user}
        onCompleted={async (updatedUser) => {
          setUser(updatedUser);
          await loadBootstrap();
          notify('success', 'Password berhasil diperbarui', 'Selamat datang di SIAKAD SMAS Kristen Amahai.');
        }}
        onLogout={handleLogout}
      />
    );
  }

  if (!bootstrap) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-sm text-slate-600">
        Memuat data akademik SMAS Kristen Amahai...
      </div>
    );
  }

  const { settings, academicYears, semesters, classes, subjects } = bootstrap;
  const activeYear = academicYears.find((y) => y.id === settings.activeAcademicYearId);
  const activeSemester = semesters.find((s) => s.id === settings.activeSemesterId);

  // Dual-hat teachers (both Guru Mapel and Wali Kelas) can toggle persona cleanly
  const canSwitchTeacherHomeroom =
    (user.role === 'guru' || user.role === 'wali_kelas') &&
    Boolean(user.homeroomClassId) &&
    user.assignments.length > 0;

  const currentMenuLabel =
    menuItems.find((m) => m.key === activeMenu)?.label || 'Dashboard';

  // Render active workspace module
  const renderContent = () => {
    switch (activeMenu) {
      case 'dashboard':
        return (
          <DashboardsView
            user={user}
            activePersona={activePersona}
            school={settings}
            activeYear={activeYear}
            activeSemester={activeSemester}
            classes={classes}
            subjects={subjects}
            onNavigate={(key) => setActiveMenu(key)}
          />
        );
      case 'jadwal_jurnal':
        return (
          <ScheduleJournalPortal
            mode="workspace"
            user={user}
            schoolOverride={settings}
          />
        );
      case 'teachers':
        return <TeachersView onRefreshBootstrap={loadBootstrap} />;
      case 'students':
        return (
          <StudentsView
            classes={classes}
            canEdit={user.role === 'admin'}
            fixedClassId={activePersona === 'wali_kelas' ? user.homeroomClassId : null}
            onRefreshBootstrap={loadBootstrap}
          />
        );
      case 'classes': {
        const scopedClasses =
          activePersona === 'guru'
            ? classes.filter((c) => user.assignments.some((a) => a.classId === c.id))
            : classes;
        return (
          <ClassesView
            classes={scopedClasses}
            subjects={subjects}
            canEdit={user.role === 'admin'}
            onRefreshBootstrap={loadBootstrap}
          />
        );
      }
      case 'subjects':
        return (
          <SubjectsView
            subjects={subjects}
            classes={classes}
            onRefreshBootstrap={loadBootstrap}
          />
        );
      case 'assignments':
        return (
          <AssignmentsView
            classes={classes}
            subjects={subjects}
            onRefreshBootstrap={loadBootstrap}
          />
        );
      case 'homerooms':
        return <HomeroomConfigView classes={classes} onRefreshBootstrap={loadBootstrap} />;
      case 'accounts':
        return <AccountsView school={settings} />;
      case 'grading':
      case 'print':
        return (
          <IntegratedGradingView
            user={user}
            school={settings}
            academicYears={academicYears}
            semesters={semesters}
            classes={classes}
            subjects={subjects}
            initialSection="nilai"
          />
        );
      case 'cp':
        return (
          <IntegratedGradingView
            user={user}
            school={settings}
            academicYears={academicYears}
            semesters={semesters}
            classes={classes}
            subjects={subjects}
            initialSection="cp"
          />
        );
      case 'descriptions':
        return (
          <IntegratedGradingView
            user={user}
            school={settings}
            academicYears={academicYears}
            semesters={semesters}
            classes={classes}
            subjects={subjects}
            initialSection="deskripsi"
          />
        );
      case 'kktp':
        return (
          <KktpPredicatesView
            school={settings}
            academicYears={academicYears}
            semesters={semesters}
            classes={classes}
            subjects={subjects}
            onRefreshBootstrap={loadBootstrap}
          />
        );
      case 'monitoring':
      case 'ketuntasan':
        return (
          <MonitoringView
            school={settings}
            academicYears={academicYears}
            semesters={semesters}
            classes={classes}
            fixedClassId={activePersona === 'wali_kelas' ? user.homeroomClassId : null}
          />
        );
      case 'journal_monitoring':
        return (
          <JournalMonitoringView
            user={user}
            activePersona={activePersona}
            school={settings}
            academicYears={academicYears}
            semesters={semesters}
            classes={classes}
            fixedClassId={activePersona === 'wali_kelas' ? user.homeroomClassId : null}
            onNavigateToJournal={() => setActiveMenu('jadwal_jurnal')}
          />
        );
      case 'rekap':
        if (activePersona === 'wali_kelas') {
          return (
            <LegerView
              school={settings}
              academicYears={academicYears}
              semesters={semesters}
              classes={classes}
              fixedClassId={user.homeroomClassId}
            />
          );
        }
        return (
          <IntegratedGradingView
            user={user}
            school={settings}
            academicYears={academicYears}
            semesters={semesters}
            classes={classes}
            subjects={subjects}
            initialSection="nilai"
          />
        );
      case 'leger':
        return (
          <LegerView
            school={settings}
            academicYears={academicYears}
            semesters={semesters}
            classes={classes}
            fixedClassId={activePersona === 'wali_kelas' ? user.homeroomClassId : null}
          />
        );
      case 'rankings':
        return (
          <RankingsView
            user={user}
            school={settings}
            academicYears={academicYears}
            semesters={semesters}
            classes={classes}
            fixedClassId={activePersona === 'wali_kelas' ? user.homeroomClassId : null}
          />
        );
      case 'certificates':
        return (
          <CertificatesView
            school={settings}
            academicYears={academicYears}
            semesters={semesters}
            classes={classes}
          />
        );
      case 'rapor':
        return (
          <RaporCenterView
            user={user}
            school={settings}
            academicYears={academicYears}
            semesters={semesters}
            classes={classes}
            fixedClassId={activePersona === 'wali_kelas' ? user.homeroomClassId : null}
          />
        );
      case 'years':
        return (
          <AcademicPeriodView
            academicYears={academicYears}
            semesters={semesters}
            focusTab="years"
            onRefreshBootstrap={loadBootstrap}
          />
        );
      case 'semesters':
        return (
          <AcademicPeriodView
            academicYears={academicYears}
            semesters={semesters}
            focusTab="semesters"
            onRefreshBootstrap={loadBootstrap}
          />
        );
      case 'sheets':
        return (
          <GoogleSheetsView
            school={settings}
            activeYear={activeYear}
            activeSemester={activeSemester}
            onRefreshBootstrap={loadBootstrap}
          />
        );
      case 'backup':
        return <BackupView activeYear={activeYear} activeSemester={activeSemester} />;
      case 'logs':
        return <ActivityLogsView />;
      case 'settings':
        return <SchoolSettingsView school={settings} onRefreshBootstrap={loadBootstrap} />;
      case 'profile':
        return <ProfileView user={user} />;
      default:
        return null;
    }
  };

  // Group menu items cleanly for Admin sidebar
  const groupedMenus: Array<{ group: string; items: MenuItem[] }> = [];
  for (const item of menuItems) {
    const gName = item.group || '';
    const last = groupedMenus[groupedMenus.length - 1];
    if (last && last.group === gName) last.items.push(item);
    else groupedMenus.push({ group: gName, items: [item] });
  }

  return (
    <div className="min-h-screen flex bg-[#F8FAFC]">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
        />
      )}

      {/* Deep Academic Navy Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-[264px] shrink-0 bg-[#0B1F3A] text-slate-200 flex flex-col border-r border-[#132C4E] transition-transform duration-200 no-print ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Brand Block */}
        <div className="px-4 py-4 border-b border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <SchoolLogo src={settings.logoUrl} size="sm" className="border-[#C69214]/60" />
            <div className="min-w-0">
              <p className="text-xs font-serif font-bold text-white truncate">
                {settings.schoolName}
              </p>
              <p className="text-[11px] text-[#E6C36A] truncate">SIAKAD · Amahai</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-300 hover:text-white"
            aria-label="Tutup menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Dual-Role Switcher for Teachers who are also Wali Kelas */}
        {canSwitchTeacherHomeroom && (
          <div className="px-3 pt-3">
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#071426] rounded-lg text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setActivePersona('guru');
                  setActiveMenu('dashboard');
                }}
                className={`py-1.5 rounded font-semibold transition-colors cursor-pointer ${
                  activePersona === 'guru' ? 'bg-[#C69214] text-[#071426]' : 'text-slate-300'
                }`}
              >
                Guru Mapel
              </button>
              <button
                type="button"
                onClick={() => {
                  setActivePersona('wali_kelas');
                  setActiveMenu('dashboard');
                }}
                className={`py-1.5 rounded font-semibold transition-colors cursor-pointer ${
                  activePersona === 'wali_kelas' ? 'bg-[#C69214] text-[#071426]' : 'text-slate-300'
                }`}
              >
                Wali Kelas
              </button>
            </div>
          </div>
        )}

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
          {groupedMenus.map((grp, gIdx) => (
            <div key={gIdx} className="space-y-0.5">
              {grp.group && (
                <p className="px-2.5 pb-1 text-[11px] font-medium text-slate-400">
                  {grp.group}
                </p>
              )}
              {grp.items.map((item) => {
                const isActive = activeMenu === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setActiveMenu(item.key);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left cursor-pointer ${
                      isActive
                        ? 'bg-[#132C4E] text-[#F3D58D] font-semibold'
                        : 'text-slate-300 hover:bg-white/5 hover:text-white'
                    }`}
                  >
                    <span className={isActive ? 'text-[#C69214]' : 'text-slate-400'}>
                      {item.icon}
                    </span>
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Bottom Logout Action */}
        <div className="p-3 border-t border-white/10">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-300 hover:bg-red-500/15 hover:text-red-200 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Main Content Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean 3-Zone Top Header Bar */}
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 lg:px-7 h-14 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-lg"
              aria-label="Buka menu navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-semibold text-[#0B1F3A] truncate">{currentMenuLabel}</span>
            </div>
          </div>

          <div className="hidden md:flex items-center gap-2 text-xs text-slate-500 whitespace-nowrap">
            <span>TA {activeYear?.name || '—'}</span>
            <span>·</span>
            <span>Semester {activeSemester?.name || '—'}</span>
            <span>·</span>
            <span className={activeSemester?.isGradingOpen ? 'text-emerald-700 font-medium' : 'text-red-700 font-medium'}>
              {activeSemester?.isGradingOpen ? 'Penilaian Dibuka' : 'Penilaian Ditutup'}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right hidden sm:block">
              <p className="text-xs font-semibold text-[#0B1F3A] leading-tight">{user.fullName}</p>
              <p className="text-[11px] text-slate-500 leading-tight capitalize">
                {activePersona.replace('_', ' ')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveMenu('profile')}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
            >
              Akun
            </button>
          </div>
        </header>

        {/* Main Workspace Canvas */}
        <main className="flex-1 p-4 sm:p-6 lg:p-7 max-w-[1600px] w-full mx-auto">
          {renderContent()}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <SiakadApp />
    </ToastProvider>
  );
}
