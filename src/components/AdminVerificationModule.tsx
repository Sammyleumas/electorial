import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  FileWarning,
  History,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../lib/api.ts';
import type {
  AdminStudentVerificationDashboardPayload,
  Department,
  ElectionEligibilityStatus,
  StudentAccountStatus,
  StudentBatchApprovalPreview,
  StudentCorrectionRequest,
  StudentVerificationRowView,
} from '../shared/types.ts';
import { STUDENT_ACCOUNT_STATUS_LABELS } from '../shared/types.ts';

interface Props {
  electionId: string;
  departments: Department[];
  permissions: string[];
  onError: (msg: string | null) => void;
  onNotice: (msg: string | null) => void;
}

type SubTab = 'all' | 'reports' | 'exceptions' | 'batch' | 'corrections' | 'history';

const STATUS_STYLE: Record<StudentAccountStatus, string> = {
  unregistered: 'text-[#5C5C58] bg-[#F7F7F5] border-[#E5E5E2]',
  registered: 'text-[#242424] bg-[#F7F7F5] border-[#D4D4D0]',
  pending_verification: 'text-[#92400E] bg-[#FFFBEB] border-[#F59E0B]/40',
  pending_admin_approval: 'text-[#C2410C] bg-[#FFF7ED] border-[#E7742B]/40',
  approved: 'text-[#1E822C] bg-[#F0FDF4] border-[#25A937]/40',
  rejected: 'text-[#B91C1C] bg-[#FEF2F2] border-[#B91C1C]/30',
  suspended: 'text-[#92400E] bg-[#FEF3C7] border-[#D97706]/40',
  revoked: 'text-[#7F1D1D] bg-[#FEE2E2] border-[#991B1B]/40',
};

function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminVerificationModule({
  electionId,
  departments,
  permissions,
  onError,
  onNotice,
}: Props) {
  const canView = permissions.includes('view_student_verification');
  const canReview = permissions.includes('review_student_accounts');
  const canApprove = permissions.includes('approve_students');
  const canBatch = permissions.includes('batch_approve_students');
  const canSuspend = permissions.includes('suspend_student_accounts');
  const canResolveCorrections = permissions.includes('resolve_correction_requests');

  const [subTab, setSubTab] = useState<SubTab>('all');
  const [payload, setPayload] = useState<AdminStudentVerificationDashboardPayload | null>(null);
  const [loading, setLoading] = useState(false);

  // Filters
  const [q, setQ] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [level, setLevel] = useState('');
  const [accountStatus, setAccountStatus] = useState('');
  const [matchStatus, setMatchStatus] = useState('');

  // Detail / side-by-side comparison modal
  const [selectedRow, setSelectedRow] = useState<StudentVerificationRowView | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [eligChoice, setEligChoice] = useState<ElectionEligibilityStatus>('eligible');
  const [eligReason, setEligReason] = useState('');

  // Batch approval state
  const [batchDeptId, setBatchDeptId] = useState('');
  const [batchPreview, setBatchPreview] = useState<StudentBatchApprovalPreview | null>(null);
  const [batchConfirmReviewed, setBatchConfirmReviewed] = useState(false);
  const [batchNote, setBatchNote] = useState('');
  const [batchBusy, setBatchBusy] = useState(false);

  // Correction resolution state
  const [corrNotes, setCorrNotes] = useState<Record<string, string>>({});
  const [corrApply, setCorrApply] = useState<Record<string, boolean>>({});

  const loadDashboard = useCallback(async () => {
    if (!canView) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (electionId) params.set('electionId', electionId);
      if (q.trim()) params.set('q', q.trim());
      if (departmentId) params.set('departmentId', departmentId);
      if (level) params.set('level', level);
      if (accountStatus) params.set('accountStatus', accountStatus);
      if (matchStatus) params.set('matchStatus', matchStatus);
      const data = await apiFetch<AdminStudentVerificationDashboardPayload>(
        `/api/admin/student-verification/dashboard?${params.toString()}`
      );
      setPayload(data);
      if (selectedRow) {
        const refreshed = data.records.find((r) => r.studentId === selectedRow.studentId);
        if (refreshed) setSelectedRow(refreshed);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to load student approval dashboard.');
    } finally {
      setLoading(false);
    }
  }, [canView, electionId, q, departmentId, level, accountStatus, matchStatus, onError, selectedRow?.studentId]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const loadBatchPreview = useCallback(async () => {
    if (!canBatch) return;
    setBatchBusy(true);
    try {
      const res = await apiFetch<{ preview: StudentBatchApprovalPreview }>(
        '/api/admin/student-verification/batch/preview',
        {
          method: 'POST',
          body: { departmentId: batchDeptId || undefined },
        }
      );
      setBatchPreview(res.preview);
      setBatchConfirmReviewed(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to generate batch preview.');
    } finally {
      setBatchBusy(false);
    }
  }, [canBatch, batchDeptId, onError]);

  useEffect(() => {
    if (subTab === 'batch' && canBatch) {
      void loadBatchPreview();
    }
  }, [subTab, canBatch, loadBatchPreview]);

  const runDecision = async (
    studentId: string,
    action:
      | 'recommend_approve'
      | 'recommend_reject'
      | 'approve'
      | 'reject'
      | 'request_correction'
      | 'suspend'
      | 'restore'
      | 'revoke'
  ) => {
    const needsReason = [
      'reject',
      'request_correction',
      'suspend',
      'revoke',
      'recommend_reject',
      'restore',
    ].includes(action);
    if (needsReason && decisionReason.trim().length < 6) {
      onError('Provide a clear audit reason (minimum 6 characters) for this action.');
      return;
    }
    onError(null);
    setActionBusy(true);
    try {
      await apiFetch(`/api/admin/student-verification/${encodeURIComponent(studentId)}/decision`, {
        method: 'POST',
        body: { action, reason: decisionReason.trim(), electionId },
      });
      setDecisionReason('');
      onNotice(`Student account action "${action.replace(/_/g, ' ')}" recorded in immutable audit history.`);
      await loadDashboard();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to record approval decision.');
    } finally {
      setActionBusy(false);
    }
  };

  const runDeleteAccount = async (studentId: string) => {
    if (decisionReason.trim().length < 6) {
      onError('Provide a clear audit reason (minimum 6 characters) before deleting this account.');
      return;
    }
    onError(null);
    setActionBusy(true);
    try {
      const res = await apiFetch<{
        deleted: boolean;
        matricNumber: string;
        hadVoted: boolean;
      }>(`/api/admin/student-verification/${encodeURIComponent(studentId)}/account`, {
        method: 'DELETE',
        body: { reason: decisionReason.trim(), electionId },
      });
      setDecisionReason('');
      setConfirmDeleteOpen(false);
      setSelectedRow(null);
      onNotice(
        res.hadVoted
          ? `Login account for ${res.matricNumber} deleted so they can re-register. Their official record and submitted vote status remain permanently preserved.`
          : `Login account for ${res.matricNumber} deleted. The official student register record is kept intact so they can re-register immediately.`
      );
      await loadDashboard();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to delete student account.');
    } finally {
      setActionBusy(false);
    }
  };

  const runEligibilityUpdate = async (studentId: string) => {
    if (eligReason.trim().length < 6) {
      onError('Provide an audit reason (minimum 6 characters) to update election eligibility.');
      return;
    }
    onError(null);
    setActionBusy(true);
    try {
      await apiFetch(
        `/api/admin/student-verification/${encodeURIComponent(studentId)}/eligibility`,
        {
          method: 'POST',
          body: { electionId, eligibilityStatus: eligChoice, reason: eligReason.trim() },
        }
      );
      setEligReason('');
      onNotice(`Election eligibility updated to "${eligChoice.replace(/_/g, ' ')}".`);
      await loadDashboard();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to update election eligibility.');
    } finally {
      setActionBusy(false);
    }
  };

  const executeBatchApproval = async () => {
    if (!batchPreview || batchPreview.exactMatchCount === 0) return;
    if (!batchConfirmReviewed) {
      onError('Confirm that you have reviewed the exact-match preview before executing batch approval.');
      return;
    }
    if (batchNote.trim().length < 6) {
      onError('Enter an audit confirmation note (minimum 6 characters).');
      return;
    }
    onError(null);
    setBatchBusy(true);
    try {
      const res = await apiFetch<{
        approvedStudentIds: string[];
        excludedCount: number;
      }>('/api/admin/student-verification/batch/approve', {
        method: 'POST',
        body: {
          departmentId: batchDeptId || undefined,
          studentIds: batchPreview.eligibleStudentIds,
          confirmReviewed: true,
          confirmationNote: batchNote.trim(),
          electionId,
        },
      });
      setBatchNote('');
      setBatchConfirmReviewed(false);
      onNotice(
        `Controlled batch approval complete: ${res.approvedStudentIds.length} exact-match student(s) approved, ${res.excludedCount} excluded.`
      );
      await Promise.all([loadDashboard(), loadBatchPreview()]);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Batch approval failed.');
    } finally {
      setBatchBusy(false);
    }
  };

  const resolveCorrection = async (reqItem: StudentCorrectionRequest, decision: 'approved' | 'rejected') => {
    const reviewNote = (corrNotes[reqItem.id] || '').trim();
    if (reviewNote.length < 6) {
      onError('Provide a review note (minimum 6 characters) before resolving a correction request.');
      return;
    }
    onError(null);
    setActionBusy(true);
    try {
      await apiFetch(
        `/api/admin/student-verification/corrections/${encodeURIComponent(reqItem.id)}/resolve`,
        {
          method: 'POST',
          body: {
            decision,
            reviewNote,
            applyToRegister: decision === 'approved' ? Boolean(corrApply[reqItem.id]) : false,
          },
        }
      );
      onNotice(`Correction request for ${reqItem.studentMatric} marked ${decision}.`);
      await loadDashboard();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to resolve correction request.');
    } finally {
      setActionBusy(false);
    }
  };

  if (!canView) {
    return (
      <div className="bg-white border border-[#E5E5E2] rounded-lg p-8 text-center space-y-2">
        <ShieldAlert className="w-7 h-7 text-[#B91C1C] mx-auto" />
        <h2 className="text-base font-bold text-[#242424]">Student Approval Access Restricted</h2>
        <p className="text-xs text-[#5C5C58] max-w-md mx-auto">
          Least-privilege RBAC restricts student account verification and approval to Registration Officers, the Election Chairperson, and Super Administrators. Technical, Candidate, and Results officers do not hold student approval privileges.
        </p>
      </div>
    );
  }

  const m = payload?.metrics;
  const rowsToShow = subTab === 'exceptions' ? (payload?.exceptionQueue ?? []) : (payload?.records ?? []);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#242424]">Student Accounts &amp; Register Statistics</h2>
          <p className="text-xs text-[#5C5C58] mt-1">
            Students matching the official register activate automatically with zero routine approval. Use this console to monitor registration coverage, suspend/restore accounts, review failure logs, and inspect duplicate matriculation reports.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadDashboard()}
          disabled={loading}
          className="px-3 py-2 text-xs font-semibold border border-[#E5E5E2] bg-white hover:border-[#242424] rounded-md inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* 8 Summary Metric Cards */}
      {m && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              ['Official Students', m.totalOfficialStudents, 'text-[#242424]'],
              ['Registered Accounts', m.totalRegisteredAccounts, 'text-[#25A937]'],
              ['Unregistered Students', m.totalUnregistered, 'text-[#5C5C58]'],
              ['Active / Approved', m.totalApproved, 'text-[#1E822C]'],
              ['Suspended / Revoked', m.totalSuspended + m.totalRevoked, 'text-[#92400E]'],
              [
                'Registration Failures',
                payload?.registrationFailureStats?.totalFailures ?? 0,
                'text-[#B91C1C]',
              ],
              [
                'Duplicate Matric Reports',
                payload?.duplicateMatricReports?.length ?? 0,
                'text-[#E7742B]',
              ],
              ['Pending Corrections', m.pendingCorrectionRequests, 'text-[#242424]'],
            ].map(([label, val, tone]) => (
              <div key={label as string} className="bg-white border border-[#E5E5E2] rounded-lg p-4">
                <p className="text-[11px] font-medium text-[#5C5C58] uppercase tracking-wide">
                  {label as string}
                </p>
                <p className={`mt-1 text-2xl font-bold font-mono tabular-nums ${tone as string}`}>
                  {val as number}
                </p>
              </div>
            ))}
          </div>

          {/* Separated Eligibility & Participation Summary Bar */}
          <div className="bg-[#F7F7F5] border border-[#E5E5E2] rounded-lg p-4 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div>
              <p className="text-[#5C5C58]">Election Eligible</p>
              <p className="font-mono font-bold text-sm text-[#1E822C] tabular-nums">{m.eligibleVoters}</p>
            </div>
            <div>
              <p className="text-[#5C5C58]">Ineligible / Excluded</p>
              <p className="font-mono font-bold text-sm text-[#B91C1C] tabular-nums">{m.ineligibleVoters}</p>
            </div>
            <div>
              <p className="text-[#5C5C58]">Votes Submitted</p>
              <p className="font-mono font-bold text-sm text-[#242424] tabular-nums">{m.votedCount}</p>
            </div>
            <div>
              <p className="text-[#5C5C58]">Approved — Not Yet Voted</p>
              <p className="font-mono font-bold text-sm text-[#5C5C58] tabular-nums">{m.notVotedCount}</p>
            </div>
          </div>
        </>
      )}

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-[#E5E5E2]">
        {(
          [
            ['all', `All Students (${payload?.records.length ?? 0})`, Users],
            [
              'reports',
              `Failures & Duplicates (${(payload?.registrationFailureStats?.totalFailures ?? 0) + (payload?.duplicateMatricReports?.length ?? 0)})`,
              ShieldAlert,
            ],
            ['exceptions', `Flagged (${payload?.exceptionQueue.length ?? 0})`, AlertTriangle],
            ['corrections', `Corrections (${m?.pendingCorrectionRequests ?? 0})`, FileWarning],
            ['history', `Audit History (${payload?.approvalHistory.length ?? 0})`, History],
            ['batch', `Legacy Batch (${m?.exactMatchPending ?? 0})`, ClipboardCheck],
          ] as Array<[SubTab, string, typeof Users]>
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`px-3.5 py-2.5 text-xs font-semibold inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
              subTab === id
                ? 'border-[#E7742B] text-[#242424]'
                : 'border-transparent text-[#5C5C58] hover:text-[#242424]'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* ALL STUDENTS / EXCEPTION QUEUE */}
      {(subTab === 'all' || subTab === 'exceptions') && (
        <div className="space-y-4">
          {/* Filters */}
          <div className="bg-white border border-[#E5E5E2] rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-[#5C5C58] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search name or matric number…"
                className="w-full pl-8 pr-3 py-2 text-xs border border-[#E5E5E2] rounded-md"
              />
            </div>
            <select
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
              className="px-2.5 py-2 text-xs border border-[#E5E5E2] rounded-md bg-white"
            >
              <option value="">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} — {d.name}
                </option>
              ))}
            </select>
            <select
              value={level}
              onChange={(e) => setLevel(e.target.value)}
              className="px-2.5 py-2 text-xs border border-[#E5E5E2] rounded-md bg-white"
            >
              <option value="">All Levels</option>
              {[100, 200, 300, 400, 500].map((lvl) => (
                <option key={lvl} value={String(lvl)}>
                  {lvl} Level
                </option>
              ))}
            </select>
            <select
              value={accountStatus}
              onChange={(e) => setAccountStatus(e.target.value)}
              className="px-2.5 py-2 text-xs border border-[#E5E5E2] rounded-md bg-white"
            >
              <option value="">All Account Statuses</option>
              {(Object.keys(STUDENT_ACCOUNT_STATUS_LABELS) as StudentAccountStatus[]).map((st) => (
                <option key={st} value={st}>
                  {STUDENT_ACCOUNT_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
            {subTab === 'all' && (
              <select
                value={matchStatus}
                onChange={(e) => setMatchStatus(e.target.value)}
                className="px-2.5 py-2 text-xs border border-[#E5E5E2] rounded-md bg-white"
              >
                <option value="">All Match Results</option>
                <option value="exact_match">Exact Match</option>
                <option value="discrepancy_flagged">Discrepancy Flagged</option>
                <option value="manual_review">Manual Review</option>
              </select>
            )}
          </div>

          <div className="bg-white border border-[#E5E5E2] rounded-lg overflow-x-auto">
            <table className="w-full text-xs text-left min-w-[780px]">
              <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-[#5C5C58]">
                <tr>
                  <th className="py-2.5 px-3">Student &amp; Matric</th>
                  <th className="py-2.5 px-3">Dept / Level</th>
                  <th className="py-2.5 px-3">Masked Contact</th>
                  <th className="py-2.5 px-3">Register Match</th>
                  <th className="py-2.5 px-3">Account Status</th>
                  <th className="py-2.5 px-3">Eligibility / Vote</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5E2]">
                {rowsToShow.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-[#5C5C58]">
                      No student records match the current filters.
                    </td>
                  </tr>
                ) : (
                  rowsToShow.map((row) => (
                    <tr key={row.studentId} className="hover:bg-[#FAFAF8]">
                      <td className="py-2.5 px-3">
                        <p className="font-semibold text-[#242424]">{row.fullName}</p>
                        <p className="font-mono text-[11px] text-[#5C5C58]">{row.matricNumber}</p>
                      </td>
                      <td className="py-2.5 px-3">
                        <p className="font-medium text-[#242424]">
                          {row.departmentCode} • {row.academicLevel}L
                        </p>
                        <p className="text-[11px] text-[#5C5C58] capitalize">{row.studentStatus}</p>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#5C5C58]">
                        <p>{row.registeredEmailMasked || row.officialEmailMasked || '—'}</p>
                        {row.emailVerified && (
                          <span className="text-[10px] text-[#1E822C] font-sans font-medium">
                            OTP Verified
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        {row.registerMatchStatus === 'exact_match' ? (
                          <span className="inline-block px-2 py-0.5 text-[11px] font-medium border border-[#25A937]/40 bg-[#F0FDF4] text-[#1E822C] rounded">
                            Exact Match
                          </span>
                        ) : row.registerMatchStatus === 'discrepancy_flagged' ? (
                          <span className="inline-block px-2 py-0.5 text-[11px] font-medium border border-[#D97706]/40 bg-[#FFFBEB] text-[#92400E] rounded">
                            {row.discrepancies.length} Discrepancy(s)
                          </span>
                        ) : (
                          <span className="text-[#5C5C58] text-[11px]">Not registered</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`inline-block px-2 py-0.5 text-[11px] font-medium border rounded ${
                            STATUS_STYLE[row.accountStatus]
                          }`}
                        >
                          {STUDENT_ACCOUNT_STATUS_LABELS[row.accountStatus]}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-[11px]">
                        <p className="capitalize font-medium text-[#242424]">
                          {row.eligibilityStatus.replace(/_/g, ' ')}
                        </p>
                        <p className="text-[#5C5C58] capitalize">
                          {row.participationStatus.replace(/_/g, ' ')}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRow(row);
                            setDecisionReason('');
                            setConfirmDeleteOpen(false);
                            setEligChoice(row.eligibilityStatus);
                            setEligReason('');
                          }}
                          className="px-2.5 py-1.5 text-[11px] font-semibold border border-[#E5E5E2] bg-white hover:border-[#242424] rounded inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          Review
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Department Registration Statistics */}
          {payload && payload.byDepartment.length > 0 && subTab === 'all' && (
            <div className="bg-white border border-[#E5E5E2] rounded-lg overflow-x-auto">
              <div className="px-4 py-3 border-b border-[#E5E5E2]">
                <h3 className="text-xs font-bold text-[#242424] uppercase tracking-wide">
                  Registration Statistics by Department
                </h3>
              </div>
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-[#5C5C58]">
                  <tr>
                    <th className="py-2 px-3">Department</th>
                    <th className="py-2 px-3 text-right">Official</th>
                    <th className="py-2 px-3 text-right">Registered</th>
                    <th className="py-2 px-3 text-right">Unregistered</th>
                    <th className="py-2 px-3 text-right">Eligible</th>
                    <th className="py-2 px-3 text-right">Voted</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E2] font-mono tabular-nums">
                  {payload.byDepartment.map((d) => (
                    <tr key={d.departmentId}>
                      <td className="py-2 px-3 font-sans font-medium text-[#242424]">
                        {d.code} — {d.name}
                      </td>
                      <td className="py-2 px-3 text-right">{d.official}</td>
                      <td className="py-2 px-3 text-right text-[#1E822C]">{d.registered}</td>
                      <td className="py-2 px-3 text-right text-[#5C5C58]">
                        {Math.max(0, d.official - d.registered)}
                      </td>
                      <td className="py-2 px-3 text-right">{d.eligible}</td>
                      <td className="py-2 px-3 text-right">{d.voted}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* REGISTRATION FAILURES & DUPLICATE MATRIC REPORTS */}
      {subTab === 'reports' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-[#E5E5E2] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E5E5E2] flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#242424] uppercase tracking-wide">
                Registration Failure Statistics
              </h3>
              <span className="text-xs font-mono font-bold text-[#B91C1C]">
                {payload?.registrationFailureStats?.totalFailures ?? 0} total
              </span>
            </div>
            <div className="p-4 space-y-4">
              {Object.keys(payload?.registrationFailureStats?.byReason ?? {}).length === 0 ? (
                <p className="text-xs text-[#5C5C58]">No failed registration attempts recorded.</p>
              ) : (
                <div className="grid grid-cols-2 gap-2 text-xs">
                  {Object.entries(payload?.registrationFailureStats?.byReason ?? {}).map(
                    ([reason, count]) => (
                      <div
                        key={reason}
                        className="p-2.5 bg-[#F7F7F5] border border-[#E5E5E2] rounded flex items-center justify-between gap-2"
                      >
                        <span className="capitalize text-[#5C5C58]">
                          {reason.replace(/_/g, ' ')}
                        </span>
                        <span className="font-mono font-bold text-[#242424]">{count}</span>
                      </div>
                    )
                  )}
                </div>
              )}

              {(payload?.registrationFailureStats?.recent ?? []).length > 0 && (
                <div className="border border-[#E5E5E2] rounded overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-[#5C5C58]">
                      <tr>
                        <th className="py-1.5 px-3">Time</th>
                        <th className="py-1.5 px-3">Masked Matric</th>
                        <th className="py-1.5 px-3">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E5E2] font-mono text-[11px]">
                      {(payload?.registrationFailureStats?.recent ?? []).slice(0, 25).map((entry) => (
                        <tr key={entry.id}>
                          <td className="py-1.5 px-3 text-[#5C5C58]">{fmtDate(entry.createdAt)}</td>
                          <td className="py-1.5 px-3">{entry.maskedMatric}</td>
                          <td className="py-1.5 px-3 font-sans capitalize">
                            {entry.reason.replace(/_/g, ' ')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className="bg-white border border-[#E5E5E2] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E5E5E2] flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#242424] uppercase tracking-wide">
                Duplicate Matriculation Number Reports
              </h3>
              <span className="text-xs font-mono font-bold text-[#E7742B]">
                {payload?.duplicateMatricReports?.length ?? 0} reports
              </span>
            </div>
            <div className="p-4">
              {(payload?.duplicateMatricReports ?? []).length === 0 ? (
                <p className="text-xs text-[#5C5C58]">
                  No duplicate matriculation numbers detected during register imports.
                </p>
              ) : (
                <div className="border border-[#E5E5E2] rounded overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-[#5C5C58]">
                      <tr>
                        <th className="py-1.5 px-3">Matric</th>
                        <th className="py-1.5 px-3">Source</th>
                        <th className="py-1.5 px-3">Detail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E5E2]">
                      {(payload?.duplicateMatricReports ?? []).slice(0, 30).map((rep) => (
                        <tr key={rep.id}>
                          <td className="py-1.5 px-3 font-mono text-[11px]">{rep.matricNumber}</td>
                          <td className="py-1.5 px-3 text-[11px] capitalize">
                            {rep.source.replace(/_/g, ' ')}
                            {rep.rowNumber ? ` (Row ${rep.rowNumber})` : ''}
                          </td>
                          <td className="py-1.5 px-3 text-[11px] text-[#5C5C58]">{rep.detail}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* CONTROLLED BATCH APPROVAL */}
      {subTab === 'batch' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#E5E5E2] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#242424]">
                  Controlled Batch Approval (Exact-Match Records Only)
                </h3>
                <p className="text-xs text-[#5C5C58] mt-0.5">
                  Automatically excludes discrepancies, rejected, suspended, revoked, and inactive student records. Every approved student is individually logged with your officer ID and timestamp.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={batchDeptId}
                  onChange={(e) => setBatchDeptId(e.target.value)}
                  className="px-2.5 py-2 text-xs border border-[#E5E5E2] rounded-md bg-white"
                >
                  <option value="">All Accessible Departments</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {d.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void loadBatchPreview()}
                  disabled={batchBusy}
                  className="px-3 py-2 text-xs font-semibold border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
                >
                  Refresh Preview
                </button>
              </div>
            </div>

            {batchPreview && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 border border-[#E5E5E2] rounded bg-[#F7F7F5]">
                    <p className="text-[#5C5C58]">Total Reviewed</p>
                    <p className="text-xl font-bold font-mono">{batchPreview.totalCandidates}</p>
                  </div>
                  <div className="p-3 border border-[#25A937]/40 rounded bg-[#F0FDF4]">
                    <p className="text-[#1E822C]">Exact Matches Ready</p>
                    <p className="text-xl font-bold font-mono text-[#1E822C]">
                      {batchPreview.exactMatchCount}
                    </p>
                  </div>
                  <div className="p-3 border border-[#D97706]/40 rounded bg-[#FFFBEB]">
                    <p className="text-[#92400E]">Discrepancies Excluded</p>
                    <p className="text-xl font-bold font-mono text-[#92400E]">
                      {batchPreview.discrepancyExcludedCount}
                    </p>
                  </div>
                  <div className="p-3 border border-[#E5E5E2] rounded bg-[#F7F7F5]">
                    <p className="text-[#5C5C58]">Blocked / Ineligible</p>
                    <p className="text-xl font-bold font-mono">
                      {batchPreview.ineligibleOrBlockedExcludedCount}
                    </p>
                  </div>
                </div>

                {batchPreview.departmentsRepresented.length > 0 && (
                  <p className="text-xs text-[#5C5C58]">
                    Departments represented:{' '}
                    <span className="font-medium text-[#242424]">
                      {batchPreview.departmentsRepresented
                        .map((d) => `${d.code} (${d.count})`)
                        .join(', ')}
                    </span>
                  </p>
                )}

                {batchPreview.eligibleStudents.length > 0 && (
                  <div className="border border-[#E5E5E2] rounded overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-[#F0FDF4] border-b border-[#E5E5E2] text-[#1E822C]">
                        <tr>
                          <th className="py-2 px-3">Eligible Exact-Match Student</th>
                          <th className="py-2 px-3">Matric</th>
                          <th className="py-2 px-3">Dept / Level</th>
                          <th className="py-2 px-3">Masked Email</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E5E2]">
                        {batchPreview.eligibleStudents.map((s) => (
                          <tr key={s.studentId}>
                            <td className="py-2 px-3 font-medium text-[#242424]">{s.fullName}</td>
                            <td className="py-2 px-3 font-mono">{s.matricNumber}</td>
                            <td className="py-2 px-3">
                              {s.departmentCode} • {s.academicLevel}L
                            </td>
                            <td className="py-2 px-3 font-mono text-[#5C5C58]">
                              {s.registeredEmailMasked}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {batchPreview.excludedRecords.length > 0 && (
                  <div className="border border-[#E5E5E2] rounded overflow-x-auto">
                    <div className="px-3 py-2 bg-[#FFFBEB] border-b border-[#E5E5E2] text-[11px] font-semibold text-[#92400E]">
                      Excluded from Batch Approval (Require Individual Review)
                    </div>
                    <table className="w-full text-xs text-left">
                      <tbody className="divide-y divide-[#E5E5E2]">
                        {batchPreview.excludedRecords.map((ex) => (
                          <tr key={ex.studentId}>
                            <td className="py-2 px-3 font-medium">{ex.fullName}</td>
                            <td className="py-2 px-3 font-mono text-[11px]">{ex.matricNumber}</td>
                            <td className="py-2 px-3 text-[11px] text-[#92400E]">{ex.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {canBatch && batchPreview.exactMatchCount > 0 && (
                  <div className="p-4 bg-[#F7F7F5] border border-[#E5E5E2] rounded-md space-y-3">
                    <label className="flex items-start gap-2 text-xs text-[#242424] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={batchConfirmReviewed}
                        onChange={(e) => setBatchConfirmReviewed(e.target.checked)}
                        className="mt-0.5 accent-[#25A937]"
                      />
                      <span>
                        I confirm that I have reviewed all{' '}
                        <strong>{batchPreview.exactMatchCount}</strong> exact-match student account(s) listed above against the official faculty register and authorize their approval.
                      </span>
                    </label>
                    <input
                      value={batchNote}
                      onChange={(e) => setBatchNote(e.target.value)}
                      placeholder="Mandatory audit confirmation note (e.g. Verified against 2025/2026 HOD register)…"
                      className="w-full px-3 py-2 text-xs bg-white border border-[#E5E5E2] rounded-md"
                    />
                    <button
                      type="button"
                      disabled={batchBusy || !batchConfirmReviewed}
                      onClick={() => void executeBatchApproval()}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[#25A937] hover:bg-[#1E822C] disabled:opacity-50 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {batchBusy
                        ? 'Approving…'
                        : `Approve ${batchPreview.exactMatchCount} Exact-Match Student(s)`}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          {payload && payload.batchHistory.length > 0 && (
            <div className="bg-white border border-[#E5E5E2] rounded-lg overflow-x-auto">
              <div className="px-4 py-3 border-b border-[#E5E5E2]">
                <h4 className="text-xs font-bold text-[#242424] uppercase tracking-wide">
                  Completed Batch Approval Runs
                </h4>
              </div>
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-[#5C5C58]">
                  <tr>
                    <th className="py-2 px-3">Time</th>
                    <th className="py-2 px-3">Officer</th>
                    <th className="py-2 px-3">Approved / Excluded</th>
                    <th className="py-2 px-3">Audit Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E2]">
                  {payload.batchHistory.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2 px-3 font-mono text-[11px]">{fmtDate(b.createdAt)}</td>
                      <td className="py-2 px-3">
                        {b.officerName} <span className="text-[#5C5C58]">({b.officerRole})</span>
                      </td>
                      <td className="py-2 px-3 font-mono">
                        <span className="text-[#1E822C] font-semibold">{b.approvedCount}</span> /{' '}
                        {b.excludedCount}
                      </td>
                      <td className="py-2 px-3 text-[#5C5C58]">{b.confirmationNote}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* CORRECTION REQUESTS */}
      {subTab === 'corrections' && (
        <div className="space-y-3">
          {(payload?.correctionRequests ?? []).length === 0 ? (
            <div className="bg-white border border-[#E5E5E2] rounded-lg p-8 text-center text-xs text-[#5C5C58]">
              No student register correction requests submitted yet.
            </div>
          ) : (
            (payload?.correctionRequests ?? []).map((cr) => (
              <div
                key={cr.id}
                className="bg-white border border-[#E5E5E2] rounded-lg p-4 space-y-3 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-[#242424]">
                      {cr.studentName}{' '}
                      <span className="font-mono font-normal text-[#5C5C58]">
                        ({cr.studentMatric} • {cr.departmentCode})
                      </span>
                    </p>
                    <p className="text-[11px] text-[#5C5C58]">
                      Submitted {fmtDate(cr.createdAt)} • Field:{' '}
                      <strong className="uppercase">{cr.fieldName.replace(/_/g, ' ')}</strong>
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 text-[11px] font-medium border rounded capitalize ${
                      cr.status === 'approved'
                        ? 'text-[#1E822C] bg-[#F0FDF4] border-[#25A937]/40'
                        : cr.status === 'rejected'
                          ? 'text-[#B91C1C] bg-[#FEF2F2] border-[#B91C1C]/30'
                          : 'text-[#92400E] bg-[#FFFBEB] border-[#D97706]/40'
                    }`}
                  >
                    {cr.status}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-[#F7F7F5] border border-[#E5E5E2] rounded">
                  <div>
                    <p className="text-[10px] uppercase text-[#5C5C58]">Official Register Value</p>
                    <p className="font-medium text-[#242424]">{cr.currentValue}</p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase text-[#5C5C58]">Requested Correction</p>
                    <p className="font-semibold text-[#E7742B]">{cr.requestedValue}</p>
                  </div>
                </div>
                <p className="text-[#5C5C58]">
                  <strong className="text-[#242424]">Student Note:</strong> {cr.supportingNote}
                </p>
                {cr.status === 'pending' && canResolveCorrections ? (
                  <div className="pt-2 border-t border-[#E5E5E2] space-y-2">
                    <input
                      value={corrNotes[cr.id] || ''}
                      onChange={(e) =>
                        setCorrNotes((prev) => ({ ...prev, [cr.id]: e.target.value }))
                      }
                      placeholder="Mandatory officer review note (min 6 chars)…"
                      className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-[#242424] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(corrApply[cr.id])}
                          onChange={(e) =>
                            setCorrApply((prev) => ({ ...prev, [cr.id]: e.target.checked }))
                          }
                          className="accent-[#25A937]"
                        />
                        Apply approved value directly to official register
                      </label>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => void resolveCorrection(cr, 'approved')}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-[#25A937] rounded cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => void resolveCorrection(cr, 'rejected')}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] rounded cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  cr.reviewNote && (
                    <p className="text-[11px] text-[#5C5C58] pt-1 border-t border-[#E5E5E2]">
                      Resolved by <strong>{cr.reviewedByName}</strong> ({fmtDate(cr.reviewedAt)}):{' '}
                      {cr.reviewNote}
                    </p>
                  )
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* IMMUTABLE APPROVAL HISTORY */}
      {subTab === 'history' && (
        <div className="bg-white border border-[#E5E5E2] rounded-lg overflow-x-auto">
          <div className="px-4 py-3 border-b border-[#E5E5E2] flex items-center justify-between">
            <h3 className="text-xs font-bold text-[#242424] uppercase tracking-wide">
              Append-Only Student Approval History
            </h3>
            <span className="text-[11px] text-[#5C5C58]">Immutable audit ledger</span>
          </div>
          <table className="w-full text-xs text-left min-w-[740px]">
            <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-[#5C5C58]">
              <tr>
                <th className="py-2 px-3">Timestamp</th>
                <th className="py-2 px-3">Student</th>
                <th className="py-2 px-3">Action</th>
                <th className="py-2 px-3">Transition</th>
                <th className="py-2 px-3">Officer</th>
                <th className="py-2 px-3">Reason / Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5E2]">
              {(payload?.approvalHistory ?? []).map((h) => (
                <tr key={h.id}>
                  <td className="py-2 px-3 font-mono text-[11px] text-[#5C5C58]">
                    {fmtDate(h.createdAt)}
                  </td>
                  <td className="py-2 px-3">
                    <span className="font-medium text-[#242424]">{h.studentName}</span>{' '}
                    <span className="font-mono text-[11px] text-[#5C5C58]">({h.studentMatric})</span>
                  </td>
                  <td className="py-2 px-3 font-semibold uppercase text-[11px]">
                    {h.action.replace(/_/g, ' ')}
                  </td>
                  <td className="py-2 px-3 font-mono text-[11px] text-[#5C5C58]">
                    {h.previousStatus} → {h.newStatus}
                  </td>
                  <td className="py-2 px-3 text-[11px]">
                    {h.officerName} <span className="text-[#5C5C58]">({h.officerRole})</span>
                  </td>
                  <td className="py-2 px-3 text-[#5C5C58]">{h.reason || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* SIDE-BY-SIDE COMPARISON & DECISION MODAL */}
      {selectedRow && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5E5E2] rounded-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-[#E5E5E2] pb-3">
              <div>
                <h3 className="text-lg font-bold text-[#242424]">{selectedRow.fullName}</h3>
                <p className="text-xs font-mono text-[#5C5C58]">
                  {selectedRow.matricNumber} • {selectedRow.departmentCode} •{' '}
                  {selectedRow.academicLevel} Level
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedRow(null);
                  setConfirmDeleteOpen(false);
                }}
                className="p-1 text-[#5C5C58] hover:text-[#242424] cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Side-by-side comparison */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="p-4 border border-[#E5E5E2] rounded-md bg-[#F7F7F5] space-y-1.5">
                <p className="font-bold text-[#242424] flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#25A937]" />
                  Official HOD Register (Authoritative)
                </p>
                <p>Name: <strong>{selectedRow.fullName}</strong></p>
                <p>Dept: <strong>{selectedRow.departmentCode} — {selectedRow.departmentName}</strong></p>
                <p>Level: <strong>{selectedRow.academicLevel} Level</strong></p>
                <p>Session: <strong>{selectedRow.academicSession}</strong></p>
                <p>Standing: <strong className="uppercase">{selectedRow.studentStatus}</strong></p>
                <p className="font-mono text-[11px]">Email: {selectedRow.officialEmailMasked || '—'}</p>
                <p className="font-mono text-[11px]">Phone: {selectedRow.officialPhoneMasked || '—'}</p>
              </div>

              <div className="p-4 border border-[#E5E5E2] rounded-md bg-white space-y-1.5">
                <p className="font-bold text-[#242424]">Submitted Student Account</p>
                {selectedRow.accountId ? (
                  <>
                    <p>
                      Status:{' '}
                      <span
                        className={`px-1.5 py-0.5 text-[11px] font-medium border rounded ${
                          STATUS_STYLE[selectedRow.accountStatus]
                        }`}
                      >
                        {STUDENT_ACCOUNT_STATUS_LABELS[selectedRow.accountStatus]}
                      </span>
                    </p>
                    <p>Match: <strong>{selectedRow.matchLabel}</strong></p>
                    <p className="font-mono text-[11px]">
                      Email: {selectedRow.registeredEmailMasked}
                      {selectedRow.emailVerified ? ' (Verified)' : ''}
                    </p>
                    <p className="font-mono text-[11px]">
                      Phone: {selectedRow.registeredPhoneMasked || '—'}{' '}
                      {selectedRow.phoneVerified ? '(Verified)' : ''}
                    </p>
                    {selectedRow.submittedSnapshot?.fullName && (
                      <p>Self-reported Name: {selectedRow.submittedSnapshot.fullName}</p>
                    )}
                    {selectedRow.submittedSnapshot?.academicLevel && (
                      <p>Self-reported Level: {selectedRow.submittedSnapshot.academicLevel}L</p>
                    )}
                    <p className="text-[11px] text-[#5C5C58]">
                      Registered: {fmtDate(selectedRow.registeredAt)}
                    </p>
                  </>
                ) : (
                  <p className="text-[#5C5C58]">
                    This student has not registered an account yet.
                  </p>
                )}
              </div>
            </div>

            {selectedRow.discrepancies.length > 0 && (
              <div className="p-3.5 bg-[#FFFBEB] border border-[#D97706]/40 rounded-md space-y-1.5 text-xs">
                <p className="font-bold text-[#92400E] flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Flagged Register Discrepancies
                </p>
                {selectedRow.discrepancies.map((disc, i) => (
                  <p key={`${disc.field}-${i}`} className="text-[#92400E]">
                    • <strong className="uppercase">{disc.field.replace(/_/g, ' ')}</strong>:{' '}
                    submitted <code className="font-mono">{disc.submittedValue}</code> vs official{' '}
                    <code className="font-mono">{disc.officialValue}</code> — {disc.note}
                  </p>
                ))}
              </div>
            )}

            {selectedRow.latestDecisionReason && (
              <p className="text-xs text-[#5C5C58]">
                Latest decision note: <strong className="text-[#242424]">{selectedRow.latestDecisionReason}</strong>
              </p>
            )}

            {/* Approval Actions */}
            {selectedRow.accountId && (canReview || canApprove || canSuspend) && (
              <div className="space-y-3 border-t border-[#E5E5E2] pt-4">
                <label className="block text-xs font-semibold text-[#242424]">
                  Committee Decision Reason / Audit Note
                </label>
                <textarea
                  rows={2}
                  value={decisionReason}
                  onChange={(e) => setDecisionReason(e.target.value)}
                  placeholder="Required for reject, request correction, suspend, restore, and revoke (min 6 chars)…"
                  className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md"
                />
                <div className="flex flex-wrap gap-2">
                  {canApprove && (
                    <>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void runDecision(selectedRow.studentId, 'approve')}
                        className="px-3.5 py-2 text-xs font-semibold text-white bg-[#25A937] hover:bg-[#1E822C] rounded cursor-pointer"
                      >
                        Approve Account
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void runDecision(selectedRow.studentId, 'reject')}
                        className="px-3.5 py-2 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded cursor-pointer"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void runDecision(selectedRow.studentId, 'request_correction')}
                        className="px-3.5 py-2 text-xs font-semibold text-[#92400E] border border-[#D97706] rounded cursor-pointer"
                      >
                        Request Correction
                      </button>
                    </>
                  )}
                  {canReview && (
                    <>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void runDecision(selectedRow.studentId, 'recommend_approve')}
                        className="px-3 py-2 text-xs font-medium border border-[#E5E5E2] rounded hover:border-[#242424] cursor-pointer"
                      >
                        Recommend Approve
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void runDecision(selectedRow.studentId, 'recommend_reject')}
                        className="px-3 py-2 text-xs font-medium border border-[#E5E5E2] rounded hover:border-[#242424] cursor-pointer"
                      >
                        Recommend Reject
                      </button>
                    </>
                  )}
                  {canSuspend && (
                    <>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void runDecision(selectedRow.studentId, 'suspend')}
                        className="px-3 py-2 text-xs font-semibold text-[#242424] bg-[#FEF3C7] border border-[#D97706]/50 rounded cursor-pointer"
                      >
                        Suspend
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void runDecision(selectedRow.studentId, 'restore')}
                        className="px-3 py-2 text-xs font-semibold text-[#1E822C] border border-[#25A937] rounded cursor-pointer"
                      >
                        Restore
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void runDecision(selectedRow.studentId, 'revoke')}
                        className="px-3 py-2 text-xs font-semibold text-white bg-[#7F1D1D] rounded cursor-pointer"
                      >
                        Revoke
                      </button>
                    </>
                  )}
                </div>

                {/* Delete Login Account (Allow Re-Registration) */}
                {(canApprove || canSuspend) && (
                  <div className="pt-3 mt-2 border-t border-[#E5E5E2]">
                    {!confirmDeleteOpen ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] text-[#5C5C58]">
                          Need this student to start registration again? Delete only their login account.
                        </p>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => setConfirmDeleteOpen(true)}
                          className="px-3 py-1.5 text-xs font-semibold text-[#B91C1C] border border-[#B91C1C]/50 hover:bg-[#FEF2F2] rounded inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete Account
                        </button>
                      </div>
                    ) : (
                      <div className="p-3.5 bg-[#FEF2F2] border border-[#B91C1C]/40 rounded-md space-y-2.5 text-xs">
                        <p className="font-bold text-[#991B1B] flex items-center gap-1.5">
                          <Trash2 className="w-3.5 h-3.5" />
                          Confirm Account Deletion for Re-Registration
                        </p>
                        <p className="text-[#7F1D1D] leading-relaxed">
                          This deletes only the login account for{' '}
                          <strong className="font-mono">{selectedRow.matricNumber}</strong> so they
                          can register again immediately. Their official student register record is
                          kept intact.
                          {selectedRow.participationStatus === 'vote_submitted'
                            ? ' Because this student has already voted, their ballot and voted status remain permanently preserved (they cannot vote a second time).'
                            : ' If they have already voted in any election, their ballot and voted status remain permanently preserved.'}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void runDeleteAccount(selectedRow.studentId)}
                            className="px-3.5 py-2 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-60 rounded cursor-pointer inline-flex items-center gap-1.5"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            {actionBusy ? 'Deleting…' : 'Yes, Delete Account'}
                          </button>
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => setConfirmDeleteOpen(false)}
                            className="px-3.5 py-2 text-xs font-medium text-[#242424] bg-white border border-[#D4D4D0] rounded cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Separate Election Eligibility Override */}
            {canApprove && (
              <div className="space-y-2 border-t border-[#E5E5E2] pt-4 text-xs">
                <p className="font-semibold text-[#242424]">
                  Separate Election Eligibility Status ({selectedRow.eligibilityStatus.replace(/_/g, ' ')})
                </p>
                <div className="flex flex-wrap gap-2">
                  <select
                    value={eligChoice}
                    onChange={(e) => setEligChoice(e.target.value as ElectionEligibilityStatus)}
                    className="px-2.5 py-2 border border-[#E5E5E2] rounded-md bg-white"
                  >
                    <option value="eligible">Eligible</option>
                    <option value="ineligible">Ineligible</option>
                    <option value="pending_review">Pending Review</option>
                    <option value="excluded">Excluded</option>
                  </select>
                  <input
                    value={eligReason}
                    onChange={(e) => setEligReason(e.target.value)}
                    placeholder="Reason for eligibility update…"
                    className="flex-1 min-w-[180px] px-3 py-2 border border-[#E5E5E2] rounded-md"
                  />
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void runEligibilityUpdate(selectedRow.studentId)}
                    className="px-3 py-2 font-semibold text-white bg-[#242424] rounded-md cursor-pointer"
                  >
                    Save Eligibility
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
