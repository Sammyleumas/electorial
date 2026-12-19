import {
  BarChart3,
  Building2,
  CalendarClock,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  Lock,
  LogOut,
  Megaphone,
  Menu,
  Printer,
  ScrollText,
  ShieldCheck,
  Trash2,
  Unlock,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { AdminCandidatesModule } from '../components/AdminCandidatesModule.tsx';
import { AdminCountdownControls } from '../components/AdminCountdownControls.tsx';
import {
  AdminPasswordChangeCard,
  AdminRolesTable,
} from '../components/AdminPasswordManager.tsx';
import { AdminRegistrationWindowControls } from '../components/AdminRegistrationWindowControls.tsx';
import { AdminVerificationModule } from '../components/AdminVerificationModule.tsx';
import { AdminVotingWindowControls } from '../components/AdminVotingWindowControls.tsx';
import { NuesaLogo, StatusText } from '../components/Brand.tsx';
import { LiveResultsBarGraphs } from '../components/LiveResultsBarGraphs.tsx';
import { OfficialResultCertificate } from '../components/OfficialResultCertificate.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { apiFetch, downloadAuthenticatedCsv, formatDateTime } from '../lib/api.ts';
import {
  ADMIN_ROLE_LABELS,
  ELECTION_STATUS_LABELS,
  ELECTION_STATUS_ORDER,
  type AdminUserAccount,
  type AuditLogEntry,
  type AuthSessionUser,
  type CandidateApplication,
  type Department,
  type Election,
  type ElectionStatus,
  type Faculty,
  type IntegrationStatus,
  type Position,
  type ResultPublicationReport,
  type StudentRecord,
} from '../shared/types.ts';

type AdminSection =
  | 'overview'
  | 'students'
  | 'verification'
  | 'candidates'
  | 'positions'
  | 'schedule'
  | 'announcements'
  | 'departments'
  | 'live-results'
  | 'results'
  | 'audit';

interface DashboardPayload {
  election: Election;
  allElections: Election[];
  faculties: Faculty[];
  departments: Department[];
  registrationStatus?: 'open' | 'closed';
  metrics: {
    totalRegistered?: number;
    totalEligible: number;
    totalAccredited: number;
    accreditationRatePct: number;
    totalApprovedCandidates: number;
    pendingApplications: number;
    totalVoted: number;
    turnoutPct: number;
  };
  byDepartment: Array<{
    departmentId: string;
    code: string;
    name: string;
    eligible: number;
    accredited: number;
    voted: number;
    turnoutPct: number;
  }>;
  byLevel: Array<{ level: number; eligible: number; accredited: number; voted: number }>;
  positions: Position[];
  securityAlerts: Array<{ id: string; severity: string; category: string; message: string; createdAt: string }>;
  recentAuditLogs: AuditLogEntry[];
  integrations: IntegrationStatus;
}

interface CsvPreview {
  rows: Array<{
    rowNumber: number;
    fullName: string;
    matricNumber: string;
    departmentCode: string;
    academicLevel: number;
    valid: boolean;
    errors: string[];
  }>;
  validCount: number;
  invalidCount: number;
}

const SAMPLE_CSV = `full_name,matric_number,department_code,academic_level,email,phone\n`;

export function AdminPortal({
  user,
  initialSection = 'overview',
  onLogout,
  onNavigate,
  onDataChanged,
}: {
  user: AuthSessionUser;
  initialSection?: AdminSection;
  onLogout: () => void;
  onNavigate: (next: AppRoute) => void;
  onDataChanged: () => void;
}) {
  const [section, setSection] = useState<AdminSection>(initialSection);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [selectedElectionId, setSelectedElectionId] = useState<string>('elec_2026');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Students & CSV
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [stuQuery, setStuQuery] = useState('');
  const [stuDept, setStuDept] = useState('');
  const [stuLevel, setStuLevel] = useState('');
  const [csvText, setCsvText] = useState(SAMPLE_CSV);
  const [csvPreview, setCsvPreview] = useState<CsvPreview | null>(null);

  // Candidates
  const [applications, setApplications] = useState<CandidateApplication[]>([]);
  const [reviewReasons, setReviewReasons] = useState<Record<string, string>>({});
  const [overrideLock, setOverrideLock] = useState(false);

  // Positions
  const [newPosTitle, setNewPosTitle] = useState('');
  const [newPosDesc, setNewPosDesc] = useState('');
  const [newPosLevel, setNewPosLevel] = useState(200);

  // Announcements
  const [annTitle, setAnnTitle] = useState('');
  const [annCat, setAnnCat] = useState('Official Notice');
  const [annBody, setAnnBody] = useState('');

  // Departments
  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');
  const [deptHod, setDeptHod] = useState('');

  // Results & Audit
  const [resultsReport, setResultsReport] = useState<ResultPublicationReport | null>(null);
  const [resultsLockedMsg, setResultsLockedMsg] = useState<string | null>(null);
  const [showDeclarationSheet, setShowDeclarationSheet] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [adminRoles, setAdminRoles] = useState<AdminUserAccount[]>([]);
  const [mustChangePassword, setMustChangePassword] = useState(
    Boolean(user.mustChangePassword)
  );

  const perms = new Set(user.permissions ?? []);
  const can = (p: string) => perms.has(p);

  const loadDashboard = useCallback(async () => {
    try {
      const data = await apiFetch<DashboardPayload>(
        `/api/admin/dashboard?electionId=${encodeURIComponent(selectedElectionId)}`
      );
      setDashboard(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    }
  }, [selectedElectionId]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const loadStudents = useCallback(async () => {
    if (!can('view_students')) return;
    const params = new URLSearchParams({ electionId: selectedElectionId });
    if (stuQuery.trim()) params.set('q', stuQuery.trim());
    if (stuDept) params.set('departmentId', stuDept);
    if (stuLevel) params.set('level', stuLevel);
    try {
      const res = await apiFetch<{ students: StudentRecord[] }>(`/api/admin/students?${params}`);
      setStudents(res.students);
    } catch {
      // handled per-role
    }
  }, [selectedElectionId, stuQuery, stuDept, stuLevel]);

  useEffect(() => {
    if (section === 'students') {
      loadStudents();
    }
    if (section === 'candidates' && can('review_candidates')) {
      apiFetch<{ applications: CandidateApplication[] }>(
        `/api/admin/applications?electionId=${encodeURIComponent(selectedElectionId)}`
      )
        .then((r) => setApplications(r.applications))
        .catch((e: Error) => setError(e.message));
    }
    if (section === 'results') {
      setResultsLockedMsg(null);
      setResultsReport(null);
      apiFetch<{ report: ResultPublicationReport }>(
        `/api/admin/results/${encodeURIComponent(selectedElectionId)}`
      )
        .then((r) => setResultsReport(r.report))
        .catch((e: Error) => setResultsLockedMsg(e.message));
    }
    if (section === 'audit') {
      apiFetch<{ roles: AdminUserAccount[] }>('/api/admin/roles')
        .then((r) => setAdminRoles(r.roles))
        .catch(() => {});
      if (can('view_audit_logs')) {
        apiFetch<{ logs: AuditLogEntry[] }>('/api/admin/audit-logs')
          .then((r) => setAuditLogs(r.logs))
          .catch(() => {});
      }
    }
  }, [section, selectedElectionId, loadStudents]);

  const flash = (msg: string) => {
    setError(null);
    setNotice(msg);
    onDataChanged();
  };

  const canViewLiveResults =
    can('reconcile_results') || can('verify_results') || can('publish_results');

  const navItems: Array<{ id: AdminSection; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview & Turnout', icon: LayoutDashboard },
    ...(canViewLiveResults
      ? [{ id: 'live-results' as const, label: 'Live Results', icon: BarChart3 }]
      : []),
    { id: 'students', label: 'Student Register', icon: Users },
    ...(can('view_student_verification')
      ? [{ id: 'verification' as const, label: 'Student Accounts', icon: ShieldCheck }]
      : []),
    { id: 'candidates', label: 'Candidates Review', icon: UserCheck },
    { id: 'positions', label: 'Electoral Positions', icon: ListChecks },
    { id: 'schedule', label: 'Election & Schedule', icon: CalendarClock },
    { id: 'announcements', label: 'Announcements', icon: Megaphone },
    { id: 'departments', label: 'Faculty & Depts', icon: Building2 },
    { id: 'results', label: 'Results & Reports', icon: BarChart3 },
    { id: 'audit', label: 'Audit Logs & Roles', icon: ScrollText },
  ];

  const handleTransition = async (nextStatus: ElectionStatus) => {
    try {
      await apiFetch(`/api/admin/elections/${encodeURIComponent(selectedElectionId)}/transition`, {
        method: 'POST',
        body: { nextStatus },
      });
      flash(`Election status updated to "${ELECTION_STATUS_LABELS[nextStatus]}".`);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transition blocked.');
    }
  };

  const handleLockCandidates = async (locked: boolean) => {
    try {
      await apiFetch(`/api/admin/elections/${encodeURIComponent(selectedElectionId)}/lock-candidates`, {
        method: 'POST',
        body: { locked },
      });
      flash(locked ? 'Candidate list locked before voting.' : 'Candidate list unlocked.');
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update lock.');
    }
  };

  const handleToggleSetting = async (key: keyof Election['settings'], value: boolean) => {
    try {
      await apiFetch(`/api/admin/elections/${encodeURIComponent(selectedElectionId)}`, {
        method: 'PATCH',
        body: { settings: { [key]: value } },
      });
      flash(`Updated election setting "${key}".`);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update setting.');
    }
  };

  const handleReviewApp = async (
    appId: string,
    action: 'pending_review' | 'approved' | 'rejected' | 'disqualified'
  ) => {
    try {
      await apiFetch(`/api/admin/applications/${encodeURIComponent(appId)}/review`, {
        method: 'POST',
        body: {
          action,
          reason: reviewReasons[appId] ?? '',
          overrideLock,
        },
      });
      flash(`Application marked as ${action.replace(/_/g, ' ')}.`);
      const r = await apiFetch<{ applications: CandidateApplication[] }>(
        `/api/admin/applications?electionId=${encodeURIComponent(selectedElectionId)}`
      );
      setApplications(r.applications);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review action failed.');
    }
  };

  const handleCsvFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
        setCsvPreview(null);
      }
    };
    reader.readAsText(file);
  };

  const handlePreviewCsv = async () => {
    try {
      const res = await apiFetch<CsvPreview>('/api/admin/students/preview-csv', {
        method: 'POST',
        body: { csvText },
      });
      setCsvPreview(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV validation failed.');
    }
  };

  const handleCommitCsv = async () => {
    try {
      const res = await apiFetch<{ imported: number; skipped: number }>('/api/admin/students/import-csv', {
        method: 'POST',
        body: { csvText },
      });
      flash(`Imported ${res.imported} student(s); skipped ${res.skipped} invalid/duplicate row(s).`);
      setCsvPreview(null);
      await Promise.all([loadStudents(), loadDashboard()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV import failed.');
    }
  };

  const handleCreatePosition = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/positions', {
        method: 'POST',
        body: {
          electionId: selectedElectionId,
          title: newPosTitle,
          description: newPosDesc,
          displayOrder: (dashboard?.positions.length ?? 0) + 1,
          minLevel: newPosLevel,
        },
      });
      setNewPosTitle('');
      setNewPosDesc('');
      flash(`Created position "${newPosTitle}".`);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create position.');
    }
  };

  const handleDeletePosition = async (id: string) => {
    try {
      await apiFetch(`/api/admin/positions/${encodeURIComponent(id)}`, { method: 'DELETE' });
      flash('Position removed.');
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cannot delete position.');
    }
  };

  const handlePublishAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/announcements', {
        method: 'POST',
        body: {
          electionId: selectedElectionId,
          title: annTitle,
          category: annCat,
          body: annBody,
        },
      });
      setAnnTitle('');
      setAnnBody('');
      flash('Official announcement published to public website.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to publish announcement.');
    }
  };

  const handleAddDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/departments', {
        method: 'POST',
        body: {
          facultyId: dashboard?.faculties[0]?.id ?? 'fac_eng',
          code: deptCode,
          name: deptName,
          hodName: deptHod || 'TBD',
        },
      });
      setDeptCode('');
      setDeptName('');
      setDeptHod('');
      flash('Department added to faculty.');
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add department.');
    }
  };

  const handleVerifyResults = async () => {
    try {
      const r = await apiFetch<{ report: ResultPublicationReport }>(
        `/api/admin/results/${encodeURIComponent(selectedElectionId)}/verify`,
        { method: 'POST' }
      );
      setResultsReport(r.report);
      flash('Results reconciled and marked Verified.');
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    }
  };

  const handlePublishResults = async () => {
    try {
      const r = await apiFetch<{ report: ResultPublicationReport }>(
        `/api/admin/results/${encodeURIComponent(selectedElectionId)}/publish`,
        { method: 'POST' }
      );
      setResultsReport(r.report);
      flash('Official results are now published publicly!');
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Publication failed.');
    }
  };

  const currentIdx = dashboard ? ELECTION_STATUS_ORDER.indexOf(dashboard.election.status) : -1;
  const nextLogicalStatus =
    currentIdx >= 0 && currentIdx < ELECTION_STATUS_ORDER.length - 1
      ? ELECTION_STATUS_ORDER[currentIdx + 1]
      : null;

  return (
    <div className="min-h-screen flex bg-[#F7F7F5] text-[#242424]">
      {/* Fixed Desktop Sidebar (256px) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-white border-r border-[#E5E5E2] flex flex-col transition-transform lg:static lg:translate-x-0 no-print ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 border-b border-[#E5E5E2] flex items-center justify-between">
          <button
            type="button"
            onClick={() => onNavigate({ page: 'home' })}
            className="flex items-center gap-2.5 cursor-pointer"
          >
            <NuesaLogo size={30} />
            <span className="font-display font-bold text-base text-[#242424]">DEPT-VOTE</span>
          </button>
          <button
            type="button"
            aria-label="Close sidebar"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 text-[#5C5C58]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-3 border-b border-[#E5E5E2] text-xs">
          <p className="font-semibold text-[#242424] truncate">{user.fullName}</p>
          <p className="text-[#C85A17] font-medium">
            {user.role ? ADMIN_ROLE_LABELS[user.role] : 'Officer'}
          </p>
          <p className="text-[#5C5C58] truncate">{user.departmentName ?? 'All Departments'}</p>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSection(item.id);
                  setSidebarOpen(false);
                  setNotice(null);
                  setError(null);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#242424] text-white font-semibold'
                    : 'text-[#5C5C58] hover:bg-[#F7F7F5] hover:text-[#242424]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-[#E5E5E2] space-y-2">
          <button
            type="button"
            onClick={() => {
              setSection('audit');
              setSidebarOpen(false);
              setNotice(null);
              setError(null);
            }}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[#242424] bg-[#F7F7F5] border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5 text-[#E7742B]" />
            Change Password
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-white border-b border-[#E5E5E2] px-4 sm:px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open menu"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 text-[#242424] hover:bg-[#F7F7F5] rounded"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-xs sm:text-sm text-[#5C5C58] truncate">
              Committee Console /{' '}
              <strong className="text-[#242424]">
                {navItems.find((i) => i.id === section)?.label}
              </strong>
            </span>
          </div>

          {dashboard && (
            <select
              aria-label="Active election"
              value={selectedElectionId}
              onChange={(e) => setSelectedElectionId(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-[#E5E5E2] rounded-md bg-white max-w-[240px] truncate"
            >
              {dashboard.allElections.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.academicSession} · {ELECTION_STATUS_LABELS[e.status]}
                </option>
              ))}
            </select>
          )}
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto space-y-6">
          {mustChangePassword && section !== 'audit' && (
            <div className="p-3.5 bg-[#FFF7ED] border border-[#E7742B]/40 rounded-md flex flex-wrap items-center justify-between gap-3 text-xs text-[#9A3412] no-print">
              <span>
                Your official password was reset by the Super Administrator. Please set a new
                personal password now.
              </span>
              <button
                type="button"
                onClick={() => setSection('audit')}
                className="px-3 py-1.5 font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded cursor-pointer"
              >
                Update Password
              </button>
            </div>
          )}
          {error && (
            <div className="p-3.5 text-xs sm:text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-md no-print">
              {error}
            </div>
          )}
          {notice && (
            <div className="p-3.5 text-xs sm:text-sm text-[#1E822C] bg-[#F0FDF4] border border-[#25A937]/40 rounded-md no-print">
              {notice}
            </div>
          )}

          {!dashboard ? (
            <p className="text-sm text-[#5C5C58]">Loading election dashboard…</p>
          ) : (
            <>
              {/* OVERVIEW */}
              {section === 'overview' && (
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                    <div>
                      <p className="text-xs text-[#5C5C58]">
                        {dashboard.election.title} ·{' '}
                        <StatusText tone="accent" label={ELECTION_STATUS_LABELS[dashboard.election.status]} />
                      </p>
                      <h1 className="mt-1 text-2xl font-bold text-[#242424]">Operational Overview</h1>
                    </div>
                    {canViewLiveResults && (
                      <button
                        type="button"
                        onClick={() => setSection('live-results')}
                        className="inline-flex items-center justify-center gap-2 px-4 min-h-[42px] text-xs font-bold uppercase tracking-wide text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-lg cursor-pointer shrink-0 whitespace-nowrap"
                      >
                        <BarChart3 className="w-4 h-4" />
                        View Live Results
                      </button>
                    )}
                  </div>

                  {/* Independent Manual Student Registration Window Controls */}
                  <AdminRegistrationWindowControls
                    election={dashboard.election}
                    serverTimeIso={dashboard.integrations.serverTimeIso}
                    canControl={can('transition_election')}
                    onUpdated={async (msg) => {
                      flash(msg);
                      await loadDashboard();
                      onDataChanged();
                    }}
                    onError={(msg) => setError(msg)}
                  />

                  {/* Independent Manual Open / Close / Reopen Voting Controls */}
                  <AdminVotingWindowControls
                    election={dashboard.election}
                    serverTimeIso={dashboard.integrations.serverTimeIso}
                    canControl={can('transition_election')}
                    onUpdated={async (msg) => {
                      flash(msg);
                      await loadDashboard();
                      onDataChanged();
                    }}
                    onError={(msg) => setError(msg)}
                  />

                  {/* KPI Metrics & OPEN/CLOSED Status Cards */}
                  <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
                    <div className="bg-white border border-[#E5E5E2] rounded-lg p-5">
                      <p className="text-xs text-[#5C5C58]">Registration Status</p>
                      <p
                        className={`mt-1.5 font-mono text-xl font-bold ${
                          (dashboard.registrationStatus ?? dashboard.election.registrationStatus ?? 'open') === 'open'
                            ? 'text-[#1E822C]'
                            : 'text-[#B91C1C]'
                        }`}
                      >
                        {(dashboard.registrationStatus ?? dashboard.election.registrationStatus ?? 'open') === 'open'
                          ? 'OPEN'
                          : 'CLOSED'}
                      </p>
                      <p className="mt-1 text-[11px] text-[#5C5C58]">Independent manual control</p>
                    </div>
                    <div className="bg-white border border-[#E5E5E2] rounded-lg p-5">
                      <p className="text-xs text-[#5C5C58]">Voting Status</p>
                      <p
                        className={`mt-1.5 font-mono text-xl font-bold ${
                          dashboard.election.status === 'voting_open'
                            ? 'text-[#1E822C]'
                            : 'text-[#242424]'
                        }`}
                      >
                        {dashboard.election.status === 'voting_open' ? 'OPEN' : 'CLOSED'}
                      </p>
                      <p className="mt-1 text-[11px] text-[#5C5C58]">
                        {ELECTION_STATUS_LABELS[dashboard.election.status]}
                      </p>
                    </div>
                    {[
                      ['Registered Students', dashboard.metrics.totalRegistered ?? 0, 'Created student accounts'],
                      ['Eligible Students', dashboard.metrics.totalEligible, 'Official register'],
                      ['Submitted Ballots', dashboard.metrics.totalVoted, 'Recorded securely & anonymously'],
                      ['Turnout Percentage', `${dashboard.metrics.turnoutPct}%`, `${dashboard.metrics.totalVoted} of ${dashboard.metrics.totalEligible} eligible`],
                    ].map(([label, val, sub]) => (
                      <div key={label as string} className="bg-white border border-[#E5E5E2] rounded-lg p-5">
                        <p className="text-xs text-[#5C5C58]">{label as string}</p>
                        <p className="mt-1.5 font-mono text-2xl font-bold text-[#242424] tabular-nums">
                          {val}
                        </p>
                        <p className="mt-1 text-[11px] text-[#5C5C58]">{sub as string}</p>
                      </div>
                    ))}
                  </div>

                  {/* Turnout by Department */}
                  <div className="bg-white border border-[#E5E5E2] rounded-lg overflow-hidden">
                    <div className="px-5 py-4 border-b border-[#E5E5E2]">
                      <h2 className="text-sm font-bold text-[#242424]">Accreditation & Turnout by Department</h2>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm text-left">
                        <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-xs text-[#5C5C58]">
                          <tr>
                            <th className="py-2.5 px-5 font-semibold">Department</th>
                            <th className="py-2.5 px-4 font-semibold text-right">Eligible</th>
                            <th className="py-2.5 px-4 font-semibold text-right">Accredited</th>
                            <th className="py-2.5 px-4 font-semibold text-right">Voted</th>
                            <th className="py-2.5 px-5 font-semibold w-44">Turnout</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E5E5E2]">
                          {dashboard.byDepartment.map((d) => (
                            <tr key={d.departmentId} className="hover:bg-[#F7F7F5]/60">
                              <td className="py-3 px-5 font-medium text-[#242424]">
                                <span className="font-mono text-xs text-[#E7742B] mr-2">{d.code}</span>
                                {d.name}
                              </td>
                              <td className="py-3 px-4 font-mono text-xs text-right tabular-nums">{d.eligible}</td>
                              <td className="py-3 px-4 font-mono text-xs text-right tabular-nums">{d.accredited}</td>
                              <td className="py-3 px-4 font-mono text-xs text-right tabular-nums">{d.voted}</td>
                              <td className="py-3 px-5">
                                <div className="flex items-center gap-2">
                                  <div className="h-1.5 flex-1 bg-[#F7F7F5] rounded-full overflow-hidden">
                                    <div
                                      className="h-full bg-[#25A937] rounded-full"
                                      style={{ width: `${Math.min(100, d.turnoutPct)}%` }}
                                    />
                                  </div>
                                  <span className="font-mono text-[11px] text-[#5C5C58] tabular-nums w-10 text-right">
                                    {d.turnoutPct}%
                                  </span>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Level Breakdown + Security Alerts */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="bg-white border border-[#E5E5E2] rounded-lg p-5">
                      <h2 className="text-sm font-bold text-[#242424] mb-3">Accreditation by Academic Level</h2>
                      <table className="w-full text-xs text-left">
                        <thead className="border-b border-[#E5E5E2] text-[#5C5C58]">
                          <tr>
                            <th className="py-2">Level</th>
                            <th className="py-2 text-right">Eligible</th>
                            <th className="py-2 text-right">Accredited</th>
                            <th className="py-2 text-right">Voted</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E5E5E2] font-mono tabular-nums">
                          {dashboard.byLevel.map((row) => (
                            <tr key={row.level}>
                              <td className="py-2 font-semibold text-[#242424]">{row.level}L</td>
                              <td className="py-2 text-right">{row.eligible}</td>
                              <td className="py-2 text-right">{row.accredited}</td>
                              <td className="py-2 text-right">{row.voted}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="bg-white border border-[#E5E5E2] rounded-lg p-5 space-y-3">
                      <h2 className="text-sm font-bold text-[#242424]">Security & Verification Alerts</h2>
                      {dashboard.securityAlerts.length === 0 ? (
                        <p className="text-xs text-[#5C5C58]">No failed rate-limits or device mismatch alerts recorded.</p>
                      ) : (
                        <div className="divide-y divide-[#E5E5E2] max-h-48 overflow-y-auto">
                          {dashboard.securityAlerts.map((a) => (
                            <div key={a.id} className="py-2 text-xs">
                              <p className="font-medium text-[#B91C1C]">{a.category.replace(/_/g, ' ')}</p>
                              <p className="text-[#5C5C58]">{a.message}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* STUDENTS & CSV IMPORTER */}
              {section === 'students' && (
                <div className="space-y-6">
                  {can('import_students') && (
                    <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h2 className="text-base font-bold text-[#242424] flex items-center gap-2">
                            <FileSpreadsheet className="w-4 h-4 text-[#E7742B]" />
                            Official Student Register Import (CSV)
                          </h2>
                          <p className="text-xs text-[#5C5C58] mt-0.5">
                            Validates department codes, levels, emails, and blocks duplicate matriculation numbers before commit.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onNavigate({ page: 'admin-student-register-import' })}
                            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-md cursor-pointer"
                          >
                            Open Excel / CSV Importer →
                          </button>
                          <label className="px-3 py-1.5 text-xs font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer">
                            Upload .CSV File
                            <input type="file" accept=".csv,text/csv" onChange={handleCsvFileUpload} className="hidden" />
                          </label>
                        </div>
                      </div>

                      <textarea
                        rows={4}
                        value={csvText}
                        onChange={(e) => {
                          setCsvText(e.target.value);
                          setCsvPreview(null);
                        }}
                        className="w-full p-3 font-mono text-xs border border-[#E5E5E2] rounded-md bg-[#F7F7F5]"
                      />

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={handlePreviewCsv}
                          className="px-4 py-2 text-xs font-semibold bg-[#242424] text-white rounded-md cursor-pointer"
                        >
                          Validate & Preview Rows
                        </button>
                        {csvPreview && csvPreview.validCount > 0 && (
                          <button
                            type="button"
                            onClick={handleCommitCsv}
                            className="px-4 py-2 text-xs font-semibold bg-[#25A937] text-white rounded-md cursor-pointer"
                          >
                            Commit {csvPreview.validCount} Valid Record(s)
                          </button>
                        )}
                      </div>

                      {csvPreview && (
                        <div className="border border-[#E5E5E2] rounded-md overflow-x-auto">
                          <div className="px-3 py-2 bg-[#F7F7F5] text-xs flex gap-4 border-b border-[#E5E5E2]">
                            <StatusText tone="success" label={`${csvPreview.validCount} valid`} />
                            <StatusText tone="danger" label={`${csvPreview.invalidCount} blocked`} />
                          </div>
                          <table className="w-full text-xs text-left">
                            <thead className="border-b border-[#E5E5E2] text-[#5C5C58]">
                              <tr>
                                <th className="py-2 px-3">Row</th>
                                <th className="py-2 px-3">Matric</th>
                                <th className="py-2 px-3">Name</th>
                                <th className="py-2 px-3">Dept/Lvl</th>
                                <th className="py-2 px-3">Validation</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E5E5E2]">
                              {csvPreview.rows.map((r) => (
                                <tr key={r.rowNumber}>
                                  <td className="py-2 px-3 font-mono">{r.rowNumber}</td>
                                  <td className="py-2 px-3 font-mono">{r.matricNumber}</td>
                                  <td className="py-2 px-3">{r.fullName}</td>
                                  <td className="py-2 px-3 font-mono">{r.departmentCode} · {r.academicLevel}L</td>
                                  <td className="py-2 px-3">
                                    {r.valid ? (
                                      <StatusText tone="success" label="Ready to import" />
                                    ) : (
                                      <span className="text-[#B91C1C]">{r.errors.join('; ')}</span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="bg-white border border-[#E5E5E2] rounded-lg overflow-hidden">
                    <div className="p-4 border-b border-[#E5E5E2] flex flex-wrap items-center gap-3">
                      <input
                        value={stuQuery}
                        onChange={(e) => setStuQuery(e.target.value)}
                        placeholder="Search name or matric number…"
                        className="px-3 py-1.5 text-xs border border-[#E5E5E2] rounded-md flex-1 min-w-[200px]"
                      />
                      <select
                        value={stuDept}
                        onChange={(e) => setStuDept(e.target.value)}
                        className="px-2.5 py-1.5 text-xs border border-[#E5E5E2] rounded-md bg-white"
                      >
                        <option value="">All Departments</option>
                        {dashboard.departments.map((d) => (
                          <option key={d.id} value={d.id}>{d.code} — {d.name}</option>
                        ))}
                      </select>
                      <select
                        value={stuLevel}
                        onChange={(e) => setStuLevel(e.target.value)}
                        className="px-2.5 py-1.5 text-xs border border-[#E5E5E2] rounded-md bg-white"
                      >
                        <option value="">All Levels</option>
                        {[100, 200, 300, 400, 500].map((l) => (
                          <option key={l} value={l}>{l}L</option>
                        ))}
                      </select>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-[#5C5C58]">
                          <tr>
                            <th className="py-2.5 px-4 font-semibold">Matric Number</th>
                            <th className="py-2.5 px-4 font-semibold">Full Name</th>
                            <th className="py-2.5 px-4 font-semibold">Dept</th>
                            <th className="py-2.5 px-4 font-semibold">Level</th>
                            <th className="py-2.5 px-4 font-semibold">Accreditation</th>
                            <th className="py-2.5 px-4 font-semibold">Voted</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E5E5E2]">
                          {students.map((s) => (
                            <tr key={s.id} className="hover:bg-[#F7F7F5]/60">
                              <td className="py-2.5 px-4 font-mono text-[#242424]">{s.matricNumber}</td>
                              <td className="py-2.5 px-4 font-medium text-[#242424]">{s.fullName}</td>
                              <td className="py-2.5 px-4 font-mono">{s.departmentCode}</td>
                              <td className="py-2.5 px-4 font-mono tabular-nums">{s.academicLevel}L</td>
                              <td className="py-2.5 px-4">
                                {s.accreditationStatus === 'accredited' ? (
                                  <StatusText tone="success" label="Accredited" />
                                ) : (
                                  <StatusText tone="neutral" label="Not accredited" />
                                )}
                              </td>
                              <td className="py-2.5 px-4">
                                {s.hasVoted ? (
                                  <StatusText tone="success" label="Yes" />
                                ) : (
                                  <span className="text-[#5C5C58]">No</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* STUDENT VERIFICATION & APPROVAL DASHBOARD */}
              {section === 'verification' && (
                <AdminVerificationModule
                  electionId={selectedElectionId}
                  departments={dashboard.departments}
                  permissions={user.permissions ?? []}
                  onError={setError}
                  onNotice={setNotice}
                />
              )}

              {/* CANDIDATES REVIEW, PUBLICATION & LOCKING (Phase 3 Module) */}
              {section === 'candidates' && (
                <AdminCandidatesModule
                  user={user}
                  election={dashboard.election}
                  positions={dashboard.positions}
                  departments={dashboard.departments}
                  onNavigate={onNavigate}
                  onFlash={flash}
                  onError={(msg) => setError(msg)}
                  onRefreshDashboard={loadDashboard}
                />
              )}

              {/* POSITIONS */}
              {section === 'positions' && (
                <div className="space-y-6">
                  {can('manage_positions') && (
                    <form onSubmit={handleCreatePosition} className="bg-white border border-[#E5E5E2] rounded-lg p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                      <div className="md:col-span-4">
                        <label className="block text-xs font-medium mb-1">Position Title</label>
                        <input
                          required
                          value={newPosTitle}
                          onChange={(e) => setNewPosTitle(e.target.value)}
                          placeholder="e.g. Assistant General Secretary"
                          className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md"
                        />
                      </div>
                      <div className="md:col-span-4">
                        <label className="block text-xs font-medium mb-1">Description</label>
                        <input
                          value={newPosDesc}
                          onChange={(e) => setNewPosDesc(e.target.value)}
                          placeholder="Short constitutional scope"
                          className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md"
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="block text-xs font-medium mb-1">Min Level</label>
                        <select
                          value={newPosLevel}
                          onChange={(e) => setNewPosLevel(Number(e.target.value))}
                          className="w-full px-2.5 py-2 text-xs border border-[#E5E5E2] rounded-md bg-white"
                        >
                          {[100, 200, 300, 400, 500].map((l) => (
                            <option key={l} value={l}>{l}L</option>
                          ))}
                        </select>
                      </div>
                      <div className="md:col-span-2">
                        <button
                          type="submit"
                          className="w-full py-2 px-3 text-xs font-semibold text-white bg-[#E7742B] rounded-md cursor-pointer"
                        >
                          Add Position
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="bg-white border border-[#E5E5E2] rounded-lg overflow-hidden">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-[#5C5C58]">
                        <tr>
                          <th className="py-3 px-4">#</th>
                          <th className="py-3 px-4">Title</th>
                          <th className="py-3 px-4">Min Level</th>
                          <th className="py-3 px-4 text-right">Approved</th>
                          <th className="py-3 px-4">Ballot Engine Mode</th>
                          <th className="py-3 px-4 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E5E2]">
                        {dashboard.positions.map((pos) => (
                          <tr key={pos.id}>
                            <td className="py-3 px-4 font-mono">{pos.displayOrder}</td>
                            <td className="py-3 px-4 font-semibold text-[#242424]">{pos.title}</td>
                            <td className="py-3 px-4 font-mono">{pos.minLevel}L</td>
                            <td className="py-3 px-4 font-mono text-right">{pos.approvedCandidateCount ?? 0}</td>
                            <td className="py-3 px-4">
                              {pos.ballotMode === 'contested' && <StatusText tone="success" label="Contested (Single choice)" />}
                              {pos.ballotMode === 'uncontested' && <StatusText tone="accent" label="Uncontested (YES / NO)" />}
                              {pos.ballotMode === 'omitted' && <StatusText tone="neutral" label="Omitted (0 candidates)" />}
                            </td>
                            <td className="py-3 px-4 text-right">
                              {can('manage_positions') && (
                                <button
                                  type="button"
                                  onClick={() => handleDeletePosition(pos.id)}
                                  className="text-[#5C5C58] hover:text-[#B91C1C] cursor-pointer"
                                  aria-label={`Delete ${pos.title}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5 inline" />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* ELECTION LIFECYCLE & SETTINGS */}
              {section === 'schedule' && (
                <div className="space-y-6">
                  <AdminRegistrationWindowControls
                    election={dashboard.election}
                    serverTimeIso={dashboard.integrations.serverTimeIso}
                    canControl={can('transition_election')}
                    onUpdated={async (msg) => {
                      flash(msg);
                      await loadDashboard();
                      onDataChanged();
                    }}
                    onError={(msg) => setError(msg)}
                  />
                  <AdminVotingWindowControls
                    election={dashboard.election}
                    serverTimeIso={dashboard.integrations.serverTimeIso}
                    canControl={can('transition_election')}
                    onUpdated={async (msg) => {
                      flash(msg);
                      await loadDashboard();
                      onDataChanged();
                    }}
                    onError={(msg) => setError(msg)}
                  />

                  <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="text-xs text-[#5C5C58]">Trusted Server Clock: {formatDateTime(dashboard.integrations.serverTimeIso)}</p>
                        <h2 className="text-lg font-bold text-[#242424] mt-0.5">
                          Current State: <span className="text-[#E7742B]">{ELECTION_STATUS_LABELS[dashboard.election.status]}</span>
                        </h2>
                      </div>
                      {can('transition_election') &&
                        nextLogicalStatus &&
                        nextLogicalStatus !== 'published' &&
                        nextLogicalStatus !== 'voting_open' &&
                        nextLogicalStatus !== 'voting_closed' && (
                          <button
                            type="button"
                            onClick={() => handleTransition(nextLogicalStatus)}
                            className="px-4 py-2.5 text-xs font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-md cursor-pointer"
                          >
                            Advance to: {ELECTION_STATUS_LABELS[nextLogicalStatus]} →
                          </button>
                        )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 text-xs">
                      {ELECTION_STATUS_ORDER.map((st, idx) => (
                        <div
                          key={st}
                          className={`px-3 py-2 rounded border ${
                            st === dashboard.election.status
                              ? 'border-[#E7742B] bg-[#FFF7F2] font-semibold text-[#242424]'
                              : idx < currentIdx
                                ? 'border-[#25A937]/30 bg-[#F0FDF4] text-[#1E822C]'
                                : 'border-[#E5E5E2] text-[#5C5C58]'
                          }`}
                        >
                          <span className="font-mono text-[10px] mr-1">{String(idx + 1).padStart(2, '0')}.</span>
                          {ELECTION_STATUS_LABELS[st]}
                        </div>
                      ))}
                    </div>
                  </div>

                  <AdminCountdownControls
                    election={dashboard.election}
                    serverTimeIso={dashboard.integrations.serverTimeIso}
                    canManage={can('manage_elections')}
                    onSaved={async (msg) => {
                      flash(msg);
                      await loadDashboard();
                      onDataChanged();
                    }}
                  />

                  <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-4">
                    <h2 className="text-base font-bold text-[#242424]">Election & Ballot Policy Settings</h2>
                    <div className="divide-y divide-[#E5E5E2] text-sm">
                      {(
                        [
                          ['allowAbstention', 'Enable Abstention Option on Ballot', 'Counts abstentions separately; never treated as YES or NO.'],
                          ['displayCandidateLevel', 'Display Academic Level Publicly', 'Shows candidate level (e.g. 400L) on public directory cards.'],
                        ] as const
                      ).map(([key, label, desc]) => (
                        <div key={key} className="py-3.5 flex items-center justify-between gap-4">
                          <div>
                            <p className="font-medium text-[#242424]">{label}</p>
                            <p className="text-xs text-[#5C5C58]">{desc}</p>
                          </div>
                          <input
                            type="checkbox"
                            disabled={!can('manage_elections')}
                            checked={Boolean(dashboard.election.settings[key])}
                            onChange={(e) => handleToggleSetting(key, e.target.checked)}
                            className="w-4 h-4 accent-[#E7742B] cursor-pointer"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* ANNOUNCEMENTS */}
              {section === 'announcements' && (
                <form onSubmit={handlePublishAnnouncement} className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-4 max-w-2xl">
                  <h2 className="text-lg font-bold text-[#242424]">Publish Official Election Announcement</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium mb-1">Title</label>
                      <input
                        required
                        value={annTitle}
                        onChange={(e) => setAnnTitle(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-[#E5E5E2] rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Category</label>
                      <select
                        value={annCat}
                        onChange={(e) => setAnnCat(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-[#E5E5E2] rounded-md bg-white"
                      >
                        <option>Official Notice</option>
                        <option>Accreditation</option>
                        <option>Candidates</option>
                        <option>Voting Day</option>
                        <option>Results</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Announcement Body</label>
                    <textarea
                      required
                      rows={4}
                      value={annBody}
                      onChange={(e) => setAnnBody(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-[#E5E5E2] rounded-md"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!can('manage_announcements')}
                    className="px-5 py-2.5 text-xs font-semibold text-white bg-[#E7742B] disabled:opacity-50 rounded-md cursor-pointer"
                  >
                    Publish Notice
                  </button>
                </form>
              )}

              {/* DEPARTMENTS */}
              {section === 'departments' && (
                <div className="space-y-6">
                  {can('manage_departments') && (
                    <form onSubmit={handleAddDepartment} className="bg-white border border-[#E5E5E2] rounded-lg p-5 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium mb-1">Code</label>
                        <input
                          required
                          value={deptCode}
                          onChange={(e) => setDeptCode(e.target.value.toUpperCase())}
                          placeholder="AGE"
                          className="w-full px-3 py-2 text-xs font-mono border border-[#E5E5E2] rounded-md"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <label className="block text-xs font-medium mb-1">Department Name</label>
                        <input
                          required
                          value={deptName}
                          onChange={(e) => setDeptName(e.target.value)}
                          placeholder="Agricultural Engineering"
                          className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <label className="block text-xs font-medium mb-1">Head of Department</label>
                        <input
                          value={deptHod}
                          onChange={(e) => setDeptHod(e.target.value)}
                          placeholder="Dr. Samuel Adeoti"
                          className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <button type="submit" className="w-full py-2 px-3 text-xs font-semibold text-white bg-[#E7742B] rounded-md cursor-pointer">
                          Add Dept
                        </button>
                      </div>
                    </form>
                  )}
                  <div className="bg-white border border-[#E5E5E2] rounded-lg overflow-hidden">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-[#5C5C58]">
                        <tr>
                          <th className="py-3 px-4">Code</th>
                          <th className="py-3 px-4">Department</th>
                          <th className="py-3 px-4">Head of Department</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E5E2]">
                        {dashboard.departments.map((d) => (
                          <tr key={d.id}>
                            <td className="py-3 px-4 font-mono font-semibold text-[#E7742B]">{d.code}</td>
                            <td className="py-3 px-4 font-medium text-[#242424]">{d.name}</td>
                            <td className="py-3 px-4 text-[#5C5C58]">{d.hodName}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* LIVE RESULTS BAR GRAPHS DASHBOARD */}
              {section === 'live-results' && canViewLiveResults && (
                <LiveResultsBarGraphs electionId={selectedElectionId} mode="admin" />
              )}

              {/* RESULTS RECONCILIATION & PUBLICATION */}
              {section === 'results' && (
                <div className="space-y-6">
                  {resultsLockedMsg ? (
                    <div className="bg-white border border-[#E5E5E2] rounded-lg p-10 text-center space-y-2">
                      <Lock className="w-6 h-6 text-[#5C5C58] mx-auto" />
                      <h2 className="text-base font-bold text-[#242424]">Candidate Standings Sealed</h2>
                      <p className="text-xs text-[#5C5C58] max-w-md mx-auto">{resultsLockedMsg}</p>
                    </div>
                  ) : resultsReport ? (
                    <div className="space-y-6">
                      <div className={`bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-4 ${showDeclarationSheet ? 'no-print' : ''}`}>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <h2 className="text-lg font-bold text-[#242424]">Results Reconciliation & Publication</h2>
                            <p className="text-xs text-[#5C5C58] mt-0.5">{resultsReport.reconciliationNotes}</p>
                          </div>
                          <div className="flex flex-wrap gap-2 no-print">
                            {can('verify_results') && !resultsReport.verifiedAt && (
                              <button
                                type="button"
                                onClick={handleVerifyResults}
                                className="px-3.5 py-2 text-xs font-semibold text-white bg-[#242424] rounded-md cursor-pointer"
                              >
                                Verify Reconciled Tally
                              </button>
                            )}
                            {can('publish_results') && resultsReport.verifiedAt && !resultsReport.published && (
                              <button
                                type="button"
                                onClick={handlePublishResults}
                                className="px-4 py-2 text-xs font-semibold text-white bg-[#25A937] rounded-md cursor-pointer"
                              >
                                Publish Official Results
                              </button>
                            )}
                            {can('export_reports') && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void downloadAuthenticatedCsv(
                                      `/api/admin/results/${encodeURIComponent(selectedElectionId)}/export-csv`,
                                      `dept-vote-results-${selectedElectionId}.csv`
                                    ).catch((err: unknown) => {
                                      setError(
                                        err instanceof Error
                                          ? err.message
                                          : 'Unable to export election results CSV.'
                                      );
                                    });
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  Export Excel / CSV
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setShowDeclarationSheet((prev) => !prev)}
                                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border rounded-md cursor-pointer ${
                                    showDeclarationSheet
                                      ? 'border-[#242424] bg-[#242424] text-white'
                                      : 'border-[#E5E5E2] bg-white text-[#242424] hover:border-[#242424]'
                                  }`}
                                >
                                  {showDeclarationSheet ? 'Standard Tally View' : 'Declaration Sheet'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!showDeclarationSheet) {
                                      setShowDeclarationSheet(true);
                                      window.setTimeout(() => window.print(), 80);
                                    } else {
                                      window.print();
                                    }
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                  Print Declaration PDF
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-[#E5E5E2] text-xs">
                          <div>
                            <p className="text-[#5C5C58]">Participations</p>
                            <p className="font-mono text-lg font-bold tabular-nums">{resultsReport.totalParticipations}</p>
                          </div>
                          <div>
                            <p className="text-[#5C5C58]">Anonymous Ballots</p>
                            <p className="font-mono text-lg font-bold tabular-nums">{resultsReport.totalAnonymousBallots}</p>
                          </div>
                          <div>
                            <p className="text-[#5C5C58]">Match Status</p>
                            <p className="mt-1">
                              {resultsReport.reconciliationMatched ? (
                                <StatusText tone="success" label="Exact Match" />
                              ) : (
                                <StatusText tone="danger" label="Discrepancy" />
                              )}
                            </p>
                          </div>
                          <div>
                            <p className="text-[#5C5C58]">Publication</p>
                            <p className="mt-1">
                              {resultsReport.published ? (
                                <StatusText tone="success" label="Published" />
                              ) : resultsReport.verifiedAt ? (
                                <StatusText tone="accent" label="Verified (Awaiting Publish)" />
                              ) : (
                                <StatusText tone="warning" label="Pending Verification" />
                              )}
                            </p>
                          </div>
                        </div>
                      </div>

                      {showDeclarationSheet ? (
                        <OfficialResultCertificate report={resultsReport} />
                      ) : (
                        resultsReport.positions.map((pos) => (
                          <div key={pos.positionId} className="bg-white border border-[#E5E5E2] rounded-lg overflow-hidden">
                            <div className="px-5 py-3 bg-[#F7F7F5] border-b border-[#E5E5E2] flex justify-between gap-2 text-xs">
                              <span className="font-bold text-sm text-[#242424]">{pos.positionTitle}</span>
                              <span className="font-mono text-[#5C5C58]">Abstentions: {pos.abstentionCount}</span>
                            </div>
                            <table className="w-full text-xs text-left">
                              <tbody className="divide-y divide-[#E5E5E2]">
                                {pos.entries.map((e, i) => (
                                  <tr key={i}>
                                    <td className="py-3 px-5 font-semibold text-[#242424]">
                                      {e.displayName} <span className="font-mono text-[#5C5C58] font-normal">({e.departmentCode})</span>
                                    </td>
                                    <td className="py-3 px-4 font-mono tabular-nums text-right">
                                      {pos.ballotMode === 'uncontested'
                                        ? `YES ${e.yesCount} / NO ${e.noCount} (${e.percentage}%)`
                                        : `${e.voteCount} votes (${e.percentage}%)`}
                                    </td>
                                    <td className="py-3 px-5 text-right">
                                      {e.outcome === 'elected' && <StatusText tone="success" label="Elected" />}
                                      {e.outcome === 'tied' && <StatusText tone="warning" label="Tied — Not Elected" />}
                                      {e.outcome === 'not_elected' && <StatusText tone="neutral" label="Not Elected" />}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ))
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-[#5C5C58]">Loading reconciliation report…</p>
                  )}
                </div>
              )}

              {/* AUDIT LOGS, ROLES & EXTERNAL INTEGRATIONS */}
              {section === 'audit' && (
                <div className="space-y-6">
                  <div className="bg-white border border-[#E5E5E2] rounded-lg p-5 space-y-3">
                    <h2 className="text-sm font-bold text-[#242424] flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-[#E7742B]" />
                      External Service Configuration Status (Server-Side .env)
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                      {[
                        ['Supabase DB & Storage', dashboard.integrations.supabaseConfigured, false],
                        ['Resend Email & OTP', dashboard.integrations.resendConfigured, false],
                        ['Termii SMS & OTP (Optional)', dashboard.integrations.termiiConfigured, true],
                        [
                          dashboard.integrations.otpRequired
                            ? 'Login OTP (Enforced)'
                            : 'Login OTP (Optional)',
                          dashboard.integrations.otpEmailAvailable ||
                            dashboard.integrations.otpSmsAvailable,
                          !dashboard.integrations.otpRequired,
                        ],
                      ].map(([label, ok, isOptional]) => (
                        <div key={label as string} className="p-3 border border-[#E5E5E2] rounded bg-[#F7F7F5]">
                          <p className="font-medium text-[#242424]">{label as string}</p>
                          <p className="mt-1">
                            {ok ? (
                              <span className="inline-flex items-center gap-1 text-[#1E822C] font-medium">
                                <CheckCircle2 className="w-3 h-3" /> Configured
                              </span>
                            ) : isOptional ? (
                              <span className="text-[#5C5C58] font-medium">Not configured (optional)</span>
                            ) : (
                              <span className="text-[#92400E] font-medium">Needs credentials in .env</span>
                            )}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <AdminPasswordChangeCard
                    user={user}
                    mustChangeNotice={mustChangePassword}
                    onPasswordChanged={(_updatedUser, msg) => {
                      setMustChangePassword(false);
                      setNotice(msg);
                      void apiFetch<{ roles: AdminUserAccount[] }>('/api/admin/roles')
                        .then((r) => setAdminRoles(r.roles))
                        .catch(() => undefined);
                      if (can('view_audit_logs')) {
                        void apiFetch<{ logs: AuditLogEntry[] }>('/api/admin/audit-logs')
                          .then((r) => setAuditLogs(r.logs))
                          .catch(() => undefined);
                      }
                    }}
                  />

                  <AdminRolesTable
                    roles={adminRoles}
                    currentUser={user}
                    onRolesUpdated={(msg, selfUser) => {
                      if (selfUser) setMustChangePassword(false);
                      setNotice(msg);
                      void apiFetch<{ roles: AdminUserAccount[] }>('/api/admin/roles')
                        .then((r) => setAdminRoles(r.roles))
                        .catch(() => undefined);
                      if (can('view_audit_logs')) {
                        void apiFetch<{ logs: AuditLogEntry[] }>('/api/admin/audit-logs')
                          .then((r) => setAuditLogs(r.logs))
                          .catch(() => undefined);
                      }
                    }}
                  />

                  {can('view_audit_logs') && (
                    <div className="bg-white border border-[#E5E5E2] rounded-lg overflow-hidden">
                      <div className="px-5 py-3 border-b border-[#E5E5E2]">
                        <h2 className="text-sm font-bold text-[#242424]">Immutable Audit Log</h2>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-[#5C5C58]">
                            <tr>
                              <th className="py-2.5 px-4">Timestamp</th>
                              <th className="py-2.5 px-4">Actor</th>
                              <th className="py-2.5 px-4">Action</th>
                              <th className="py-2.5 px-4">Details</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E5E5E2]">
                            {auditLogs.map((log) => (
                              <tr key={log.id}>
                                <td className="py-2.5 px-4 font-mono whitespace-nowrap tabular-nums text-[#5C5C58]">
                                  {formatDateTime(log.createdAt)}
                                </td>
                                <td className="py-2.5 px-4 whitespace-nowrap font-medium">
                                  {log.actorName} <span className="text-[#5C5C58]">({log.actorRole})</span>
                                </td>
                                <td className="py-2.5 px-4 font-mono text-[#242424] whitespace-nowrap">{log.action}</td>
                                <td className="py-2.5 px-4 text-[#5C5C58]">{log.details}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
