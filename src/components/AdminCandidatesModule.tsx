import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Flag,
  Globe,
  History,
  Lock,
  MessageSquareLock,
  Search,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { CandidatePortrait, StatusText } from './Brand.tsx';
import type { AppRoute } from './PublicLayout.tsx';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import type {
  AuthSessionUser,
  CandidateApplication,
  CandidateApplicationStatus,
  CandidateLockPreview,
  Department,
  Election,
  Position,
} from '../shared/types.ts';

type SubTab = 'queue' | 'publication';

type ReviewActionType = 'pending_review' | 'approved' | 'rejected' | 'disqualified' | 'request_correction';

interface RegisterVerification {
  foundInRegister: boolean;
  facultyMatches: boolean;
  departmentMatches: boolean;
  levelMatches: boolean;
  meetsMinLevel: boolean;
  officialFullName: string | null;
  officialDepartment: string | null;
  officialLevel: number | null;
}

function statusTone(status: CandidateApplicationStatus): 'success' | 'accent' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'approved':
      return 'success';
    case 'submitted':
    case 'pending_review':
      return 'warning';
    case 'rejected':
    case 'disqualified':
      return 'danger';
    default:
      return 'neutral';
  }
}

export function AdminCandidatesModule({
  user,
  election,
  positions,
  departments,
  onNavigate,
  onFlash,
  onError,
  onRefreshDashboard,
}: {
  user: AuthSessionUser;
  election: Election;
  positions: Position[];
  departments: Department[];
  onNavigate: (next: AppRoute) => void;
  onFlash: (msg: string) => void;
  onError: (msg: string) => void;
  onRefreshDashboard: () => Promise<void>;
}) {
  const perms = new Set(user.permissions ?? []);
  const can = (p: string) => perms.has(p);

  const [subTab, setSubTab] = useState<SubTab>('queue');

  // Queue filters & pagination
  const [apps, setApps] = useState<CandidateApplication[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);

  const [q, setQ] = useState('');
  const [filterPos, setFilterPos] = useState('');
  const [filterDept, setFilterDept] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [dateFrom, setDateFrom] = useState('');

  // Detail modal
  const [detailApp, setDetailApp] = useState<CandidateApplication | null>(null);
  const [regCheck, setRegCheck] = useState<RegisterVerification | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Reviewer inputs
  const [feedbackText, setFeedbackText] = useState('');
  const [internalNoteText, setInternalNoteText] = useState('');
  const [standaloneNote, setStandaloneNote] = useState('');
  const [flagNote, setFlagNote] = useState('');
  const [overrideLock, setOverrideLock] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<ReviewActionType | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalNotice, setModalNotice] = useState<string | null>(null);

  // Delete application modal
  const [deleteTarget, setDeleteTarget] = useState<CandidateApplication | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteOverrideLock, setDeleteOverrideLock] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Publication & Lock preview
  const [lockPreview, setLockPreview] = useState<CandidateLockPreview | null>(null);
  const [lockNotes, setLockNotes] = useState('');
  const [lockConfirmOpen, setLockConfirmOpen] = useState(false);

  const loadQueue = useCallback(async () => {
    if (!can('view_candidate_applications')) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({
        electionId: election.id,
        page: String(page),
        pageSize: '12',
      });
      if (q.trim()) params.set('q', q.trim());
      if (filterPos) params.set('positionId', filterPos);
      if (filterDept) params.set('departmentId', filterDept);
      if (filterStatus) params.set('status', filterStatus);
      if (dateFrom) params.set('dateFrom', dateFrom);

      const res = await apiFetch<{
        applications: CandidateApplication[];
        total: number;
        page: number;
        totalPages: number;
      }>(`/api/admin/applications?${params}`);
      setApps(res.applications);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to load candidate applications.');
    } finally {
      setLoading(false);
    }
  }, [election.id, page, q, filterPos, filterDept, filterStatus, dateFrom]);

  const loadLockPreview = useCallback(async () => {
    if (!can('view_candidate_applications')) return;
    try {
      const res = await apiFetch<{ preview: CandidateLockPreview }>(
        `/api/admin/elections/${encodeURIComponent(election.id)}/candidate-lock-preview`
      );
      setLockPreview(res.preview);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to load publication preview.');
    }
  }, [election.id]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    if (subTab === 'publication') {
      loadLockPreview();
    }
  }, [subTab, loadLockPreview]);

  const openDetail = async (appId: string) => {
    setLoadingDetail(true);
    setPendingConfirm(null);
    setFeedbackText('');
    setInternalNoteText('');
    setStandaloneNote('');
    setOverrideLock(false);
    setModalError(null);
    setModalNotice(null);
    try {
      const res = await apiFetch<{
        application: CandidateApplication;
        registerVerification: RegisterVerification;
      }>(`/api/admin/applications/${encodeURIComponent(appId)}`);
      setDetailApp(res.application);
      setRegCheck(res.registerVerification);
      setFlagNote(res.application.completenessFlagNote ?? '');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load application details.';
      setModalError(msg);
      onError(msg);
    } finally {
      setLoadingDetail(false);
    }
  };

  const executeReviewAction = async (action: ReviewActionType) => {
    if (!detailApp) return;
    setModalError(null);
    setModalNotice(null);
    onError('');

    const cleanReason = feedbackText.trim();
    if (election.candidateListLocked) {
      if (!can('override_locked_candidates')) {
        const msg =
          'Candidate list is locked. Post-lock changes require Election Chairperson or Super Admin override approval.';
        setModalError(msg);
        onError(msg);
        return;
      }
      if (!overrideLock) {
        const msg =
          'The candidate list is locked. Check "Authorize Chairperson post-lock override" and enter a reason (at least 10 characters) to continue.';
        setModalError(msg);
        onError(msg);
        return;
      }
      if (cleanReason.length < 10) {
        const msg =
          'Provide a written decision reason (minimum 10 characters) for any post-lock change.';
        setModalError(msg);
        onError(msg);
        return;
      }
    } else if (
      (action === 'rejected' || action === 'disqualified' || action === 'request_correction') &&
      cleanReason.length < 5
    ) {
      const msg =
        'Provide a clear written reason/feedback (minimum 5 characters) before completing this action.';
      setModalError(msg);
      onError(msg);
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ application: CandidateApplication }>(
        `/api/admin/applications/${encodeURIComponent(detailApp.id)}/review`,
        {
          method: 'POST',
          body: {
            action,
            reason: cleanReason,
            internalNote: internalNoteText.trim(),
            overrideLock,
          },
        }
      );
      setDetailApp(res.application);
      setPendingConfirm(null);
      setFeedbackText('');
      setInternalNoteText('');
      setOverrideLock(false);
      const okMsg =
        action === 'approved'
          ? `Approved and published ${res.application.fullName} (${res.application.applicationReference}) to the Candidates page.`
          : action === 'rejected'
            ? `Rejected ${res.application.fullName} (${res.application.applicationReference}) and removed from the public directory.`
            : action === 'disqualified'
              ? `Disqualified ${res.application.fullName} (${res.application.applicationReference}) and removed from the public directory.`
              : `Updated ${res.application.applicationReference} → ${action.replace(/_/g, ' ')}.`;
      setModalNotice(okMsg);
      onFlash(okMsg);
      await Promise.all([loadQueue(), loadLockPreview(), onRefreshDashboard()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Review action failed.';
      setModalError(msg);
      onError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const openDeleteModal = (app: CandidateApplication, prefillReason = '') => {
    setDeleteTarget(app);
    setDeleteReason(prefillReason.trim());
    setDeleteOverrideLock(false);
    setDeleteError(null);
  };

  const executeDeleteApplication = async () => {
    if (!deleteTarget) return;
    setDeleteError(null);
    onError('');

    const cleanReason = deleteReason.trim();
    if (election.candidateListLocked) {
      if (!can('override_locked_candidates')) {
        const msg =
          'Candidate list is locked. Post-lock deletion requires Election Chairperson or Super Admin override approval.';
        setDeleteError(msg);
        onError(msg);
        return;
      }
      if (!deleteOverrideLock) {
        const msg =
          'The candidate list is locked. Check "Authorize Chairperson post-lock override" and enter a reason (at least 10 characters) to delete this application.';
        setDeleteError(msg);
        onError(msg);
        return;
      }
      if (cleanReason.length < 10) {
        const msg =
          'Provide a written reason (minimum 10 characters) for deleting a candidate application after locking.';
        setDeleteError(msg);
        onError(msg);
        return;
      }
    } else if (cleanReason.length < 6) {
      const msg = 'Provide a clear written reason (minimum 6 characters) to delete this candidate application.';
      setDeleteError(msg);
      onError(msg);
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{
        deleted: true;
        applicationId: string;
        applicationReference: string;
        fullName: string;
        positionTitle: string;
        reason: string;
      }>(`/api/admin/applications/${encodeURIComponent(deleteTarget.id)}`, {
        method: 'DELETE',
        body: {
          reason: cleanReason,
          overrideLock: deleteOverrideLock,
        },
      });
      if (detailApp?.id === deleteTarget.id) {
        setDetailApp(null);
        setPendingConfirm(null);
        setFeedbackText('');
        setInternalNoteText('');
        setOverrideLock(false);
        setModalError(null);
        setModalNotice(null);
      }
      setDeleteTarget(null);
      setDeleteReason('');
      setDeleteOverrideLock(false);
      setDeleteError(null);
      onFlash(
        `Deleted application ${res.applicationReference} for ${res.fullName} (${res.positionTitle}). Reason recorded in audit trail.`
      );
      await Promise.all([loadQueue(), loadLockPreview(), onRefreshDashboard()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to delete candidate application.';
      setDeleteError(msg);
      onError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddInternalNote = async () => {
    if (!detailApp) return;
    if (standaloneNote.trim().length < 3) {
      setModalError('Enter an internal note of at least 3 characters.');
      return;
    }
    setModalError(null);
    setModalNotice(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ application: CandidateApplication }>(
        `/api/admin/applications/${encodeURIComponent(detailApp.id)}/internal-note`,
        {
          method: 'POST',
          body: { note: standaloneNote.trim() },
        }
      );
      setDetailApp(res.application);
      setStandaloneNote('');
      const msg = 'Internal reviewer note saved (never visible to candidate).';
      setModalNotice(msg);
      onFlash(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save internal note.';
      setModalError(msg);
      onError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleFlag = async (flagged: boolean) => {
    if (!detailApp) return;
    setModalError(null);
    setModalNotice(null);
    if (flagged && flagNote.trim().length < 5) {
      const msg = 'Enter a short note (at least 5 characters) explaining the missing information.';
      setModalError(msg);
      onError(msg);
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ application: CandidateApplication }>(
        `/api/admin/applications/${encodeURIComponent(detailApp.id)}/flag`,
        {
          method: 'POST',
          body: { flagged, note: flagNote.trim() },
        }
      );
      setDetailApp(res.application);
      const msg = flagged ? 'Application flagged for missing information.' : 'Completeness flag cleared.';
      setModalNotice(msg);
      onFlash(msg);
      await loadQueue();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update completeness flag.';
      setModalError(msg);
      onError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handlePublishSingle = async (appId: string, published: boolean) => {
    setModalError(null);
    setModalNotice(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ application: CandidateApplication }>(
        `/api/admin/applications/${encodeURIComponent(appId)}/publish`,
        {
          method: 'POST',
          body: { published },
        }
      );
      if (detailApp?.id === appId) {
        setDetailApp(res.application);
      }
      const msg = published
        ? `${res.application.fullName} is now published in the public Candidates Directory.`
        : `${res.application.fullName} removed from the public Candidates Directory.`;
      setModalNotice(msg);
      onFlash(msg);
      await Promise.all([loadQueue(), loadLockPreview(), onRefreshDashboard()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Publication update failed.';
      setModalError(msg);
      onError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handlePublishAll = async () => {
    setSubmitting(true);
    try {
      const res = await apiFetch<{ updatedCount: number }>('/api/admin/candidates/publish-bulk', {
        method: 'POST',
        body: { electionId: election.id, published: true },
      });
      onFlash(`Published ${res.updatedCount} approved candidate profile(s) to the public directory.`);
      await Promise.all([loadQueue(), loadLockPreview(), onRefreshDashboard()]);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Bulk publication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLockToggle = async (locked: boolean) => {
    setSubmitting(true);
    try {
      await apiFetch(`/api/admin/elections/${encodeURIComponent(election.id)}/lock-candidates`, {
        method: 'POST',
        body: { locked, notes: lockNotes.trim() || undefined },
      });
      setLockConfirmOpen(false);
      setLockNotes('');
      onFlash(
        locked
          ? 'Candidate list locked and immutable SHA-256 snapshot recorded.'
          : 'Candidate list unlocked with authorized Chairperson action.'
      );
      await Promise.all([loadLockPreview(), onRefreshDashboard()]);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to update candidate list lock.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!can('view_candidate_applications')) {
    return (
      <div className="bg-white border border-[#E5E5E2] rounded-lg p-8 text-center space-y-2">
        <h2 className="text-base font-bold text-[#242424]">Restricted Module</h2>
        <p className="text-xs text-[#5C5C58] max-w-md mx-auto">
          Under least-privilege governance, your assigned administrative role does not have candidate application review or approval privileges.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E5E2] pb-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('queue')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md cursor-pointer ${
              subTab === 'queue'
                ? 'bg-[#242424] text-white'
                : 'bg-white border border-[#E5E5E2] text-[#5C5C58] hover:text-[#242424]'
            }`}
          >
            Applications Queue ({total})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('publication')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md cursor-pointer ${
              subTab === 'publication'
                ? 'bg-[#242424] text-white'
                : 'bg-white border border-[#E5E5E2] text-[#5C5C58] hover:text-[#242424]'
            }`}
          >
            Publication & List Locking
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <StatusText
            tone={election.candidateListLocked ? 'danger' : 'success'}
            label={election.candidateListLocked ? 'Candidate List Locked' : 'List Unlocked'}
          />
          <button
            type="button"
            onClick={() => onNavigate({ page: 'candidates' })}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            Preview Public Directory
          </button>
        </div>
      </div>

      {/* QUEUE SUB-TAB */}
      {subTab === 'queue' && (
        <div className="bg-white border border-[#E5E5E2] rounded-lg overflow-hidden">
          <div className="p-4 border-b border-[#E5E5E2] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-[#5C5C58] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
                placeholder="Search name, matric number, or ref…"
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-[#E5E5E2] rounded-md"
              />
            </div>
            <select
              value={filterPos}
              onChange={(e) => {
                setFilterPos(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-1.5 text-xs border border-[#E5E5E2] rounded-md bg-white"
            >
              <option value="">All Positions</option>
              {positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
            <select
              value={filterDept}
              onChange={(e) => {
                setFilterDept(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-1.5 text-xs border border-[#E5E5E2] rounded-md bg-white"
            >
              <option value="">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} — {d.name}
                </option>
              ))}
            </select>
            <div className="flex gap-2">
              <select
                value={filterStatus}
                onChange={(e) => {
                  setFilterStatus(e.target.value);
                  setPage(1);
                }}
                className="flex-1 px-2 py-1.5 text-xs border border-[#E5E5E2] rounded-md bg-white"
              >
                <option value="">All Statuses</option>
                {['draft', 'submitted', 'pending_review', 'approved', 'rejected', 'withdrawn', 'disqualified'].map(
                  (st) => (
                    <option key={st} value={st}>
                      {st.replace(/_/g, ' ')}
                    </option>
                  )
                )}
              </select>
              <input
                type="date"
                aria-label="Submitted from date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
                className="px-2 py-1.5 text-xs border border-[#E5E5E2] rounded-md bg-white"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-[#5C5C58]">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Candidate</th>
                  <th className="py-2.5 px-3 font-semibold">Matric / Ref</th>
                  <th className="py-2.5 px-3 font-semibold">Dept / Level</th>
                  <th className="py-2.5 px-3 font-semibold">Position</th>
                  <th className="py-2.5 px-3 font-semibold">Submitted</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5E2]">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-[#5C5C58]">
                      Loading candidate applications…
                    </td>
                  </tr>
                ) : apps.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-[#5C5C58]">
                      No candidate applications match your filters.
                    </td>
                  </tr>
                ) : (
                  apps.map((app) => (
                    <tr key={app.id} className="hover:bg-[#F7F7F5]/60">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded overflow-hidden border border-[#E5E5E2] shrink-0">
                            <CandidatePortrait
                              name={app.fullName}
                              departmentCode={app.departmentCode}
                              photoUrl={app.photoUrl}
                              aspect="square"
                              size="xs"
                            />
                          </div>
                          <div>
                            <p className="font-semibold text-[#242424]">{app.fullName}</p>
                            {app.completenessFlagged && (
                              <span className="text-[10px] text-[#92400E] font-medium">Flagged incomplete</span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px]">
                        <p className="text-[#242424]">{app.matricNumber}</p>
                        <p className="text-[#5C5C58]">{app.applicationReference}</p>
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums">
                        {app.departmentCode} · {app.academicLevel}L
                      </td>
                      <td className="py-3 px-3 font-medium text-[#242424]">{app.positionTitle}</td>
                      <td className="py-3 px-3 font-mono text-[11px] text-[#5C5C58] tabular-nums">
                        {app.submittedAt ? formatDateTime(app.submittedAt) : 'Draft'}
                      </td>
                      <td className="py-3 px-3 space-y-0.5">
                        <div>
                          <StatusText
                            tone={statusTone(app.status)}
                            label={app.status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                          />
                        </div>
                        {app.status === 'approved' && (
                          <div className="text-[10px] text-[#5C5C58]">
                            {app.isPublished ? 'Published' : 'Unpublished'}
                          </div>
                        )}
                        {app.correctionRequested && (
                          <div className="text-[10px] text-[#92400E]">Revision requested</div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDetail(app.id)}
                            className="px-3 py-1.5 text-xs font-semibold text-[#242424] border border-[#E5E5E2] hover:border-[#242424] rounded-md cursor-pointer"
                          >
                            Review
                          </button>
                          {can('review_candidates') && (
                            <button
                              type="button"
                              onClick={() => openDeleteModal(app)}
                              title="Delete candidate application"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#B91C1C] border border-[#B91C1C]/35 hover:bg-[#FEF2F2] rounded-md cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="px-4 py-3 border-t border-[#E5E5E2] flex items-center justify-between text-xs text-[#5C5C58]">
              <span>
                Page {page} of {totalPages} ({total} total)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="px-3 py-1 border border-[#E5E5E2] rounded disabled:opacity-40 cursor-pointer"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1 border border-[#E5E5E2] rounded disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* PUBLICATION & LOCKING SUB-TAB */}
      {subTab === 'publication' && lockPreview && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              ['Approved Candidates', lockPreview.totalApproved, 'Cleared by committee'],
              ['Officially Published', lockPreview.totalPublished, 'Visible in public directory'],
              ['Approved — Unpublished', lockPreview.totalUnpublishedApproved, 'Awaiting publication'],
              ['Unresolved Issues', lockPreview.unresolvedIssues.length, 'Pending / flagged / revisions'],
            ].map(([label, val, sub]) => (
              <div key={label as string} className="bg-white border border-[#E5E5E2] rounded-lg p-4">
                <p className="text-xs text-[#5C5C58]">{label as string}</p>
                <p className="mt-1 font-mono text-2xl font-bold text-[#242424] tabular-nums">
                  {val as number}
                </p>
                <p className="mt-0.5 text-[11px] text-[#5C5C58]">{sub as string}</p>
              </div>
            ))}
          </div>

          {/* Action Banner */}
          <div className="bg-white border border-[#E5E5E2] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-[#242424]">Official Candidate Publication & Locking</h2>
              <p className="text-xs text-[#5C5C58] mt-0.5">
                Approving a candidate publishes their profile immediately to the public Candidates page. Locking preserves an immutable SHA-256 snapshot of the final approved list.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {can('publish_candidates') && lockPreview.totalUnpublishedApproved > 0 && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handlePublishAll}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#25A937] hover:bg-[#1E822C] rounded-md cursor-pointer"
                >
                  <Globe className="w-3.5 h-3.5" />
                  Publish All Approved ({lockPreview.totalUnpublishedApproved})
                </button>
              )}
              {can('lock_candidates') && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    election.candidateListLocked ? handleLockToggle(false) : setLockConfirmOpen(true)
                  }
                  className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md cursor-pointer ${
                    election.candidateListLocked
                      ? 'border border-[#E5E5E2] text-[#242424] hover:border-[#242424]'
                      : 'bg-[#242424] text-white hover:bg-black'
                  }`}
                >
                  {election.candidateListLocked ? (
                    <>
                      <Unlock className="w-3.5 h-3.5" />
                      Unlock Candidate List
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5" />
                      Lock Approved List & Snapshot
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Unresolved & Missing Warnings */}
          {(lockPreview.unresolvedIssues.length > 0 || lockPreview.missingProfileWarnings.length > 0) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {lockPreview.unresolvedIssues.length > 0 && (
                <div className="bg-[#FFFBEB] border border-[#D97706]/40 rounded-lg p-4 space-y-2 text-xs">
                  <p className="font-bold text-[#92400E] flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    Unresolved Review Issues ({lockPreview.unresolvedIssues.length})
                  </p>
                  <ul className="space-y-1.5 text-[#92400E]">
                    {lockPreview.unresolvedIssues.map((u) => (
                      <li key={u.applicationId} className="flex items-center justify-between gap-2">
                        <span>
                          <strong className="font-mono">{u.applicationReference}</strong> {u.fullName} ({u.positionTitle}) — {u.issue}
                        </span>
                        <button
                          type="button"
                          onClick={() => openDetail(u.applicationId)}
                          className="underline shrink-0 cursor-pointer"
                        >
                          Open
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {lockPreview.missingProfileWarnings.length > 0 && (
                <div className="bg-white border border-[#E5E5E2] rounded-lg p-4 space-y-2 text-xs">
                  <p className="font-bold text-[#242424]">
                    Approved Candidates Missing Optional Media/Details ({lockPreview.missingProfileWarnings.length})
                  </p>
                  <ul className="space-y-1 text-[#5C5C58] max-h-40 overflow-y-auto">
                    {lockPreview.missingProfileWarnings.map((w) => (
                      <li key={w.applicationId}>
                        <strong className="text-[#242424]">{w.fullName}</strong> ({w.positionTitle}): missing{' '}
                        {w.missingFields.join(', ')}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Grouped by Position */}
          <div className="space-y-3">
            {lockPreview.byPosition.map((group) => (
              <div key={group.positionId} className="bg-white border border-[#E5E5E2] rounded-lg overflow-hidden">
                <div className="px-4 py-3 bg-[#F7F7F5] border-b border-[#E5E5E2] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[#242424]">{group.positionTitle}</span>
                  <span className="font-mono text-[#5C5C58] tabular-nums">
                    {group.approvedCount} approved · {group.publishedCount} published · Mode:{' '}
                    <strong className="text-[#242424] uppercase">{group.ballotMode}</strong>
                  </span>
                </div>
                {group.candidates.length === 0 ? (
                  <p className="px-4 py-3 text-xs text-[#5C5C58]">
                    0 approved candidates — this position will be automatically omitted from the ballot.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E5E5E2]">
                    {group.candidates.map((c) => (
                      <div key={c.candidateId} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-3">
                          <span className="font-mono text-[#5C5C58] w-5">#{c.ballotOrder}</span>
                          <span className="font-semibold text-[#242424]">{c.fullName}</span>
                          <span className="font-mono text-[#5C5C58]">
                            {c.departmentCode} · {c.academicLevel}L · {c.applicationReference}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <StatusText
                            tone={c.isPublished ? 'success' : 'neutral'}
                            label={c.isPublished ? 'Published' : 'Unpublished'}
                          />
                          {can('publish_candidates') && (
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => handlePublishSingle(c.applicationId, !c.isPublished)}
                              className="px-2.5 py-1 text-[11px] font-medium border border-[#E5E5E2] rounded hover:border-[#242424] cursor-pointer"
                            >
                              {c.isPublished ? 'Unpublish' : 'Publish'}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Snapshot History */}
          {lockPreview.snapshots.length > 0 && (
            <div className="bg-white border border-[#E5E5E2] rounded-lg p-5 space-y-3">
              <h3 className="text-sm font-bold text-[#242424] flex items-center gap-2">
                <History className="w-4 h-4 text-[#E7742B]" />
                Immutable Candidate List Lock Snapshots
              </h3>
              <div className="divide-y divide-[#E5E5E2] text-xs">
                {lockPreview.snapshots.map((s) => (
                  <div key={s.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[#242424]">
                        Snapshot v{s.snapshotVersion} · Locked by {s.lockedByName}
                      </p>
                      <p className="text-[#5C5C58]">{s.notes}</p>
                    </div>
                    <div className="text-right font-mono text-[11px] text-[#5C5C58] tabular-nums">
                      <p>
                        {s.totalApproved} approved / {s.totalPublished} published
                      </p>
                      <p>SHA-256: {s.snapshotHash.slice(0, 16)}…</p>
                      <p>{formatDateTime(s.createdAt)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* DETAIL REVIEW MODAL */}
      {(detailApp || loadingDetail) && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
          <div className="bg-white border border-[#E5E5E2] rounded-lg max-w-4xl w-full max-h-[92vh] overflow-y-auto flex flex-col">
            <div className="sticky top-0 z-10 bg-white border-b border-[#E5E5E2] px-5 py-4 flex items-center justify-between gap-4">
              <div>
                <p className="font-mono text-xs text-[#5C5C58]">
                  {detailApp?.applicationReference ?? 'Loading…'} · Reviewer View (Authorized Only)
                </p>
                <h2 className="text-lg font-bold text-[#242424]">
                  {detailApp ? `${detailApp.fullName} — ${detailApp.positionTitle}` : 'Loading application…'}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close review"
                onClick={() => {
                  setDetailApp(null);
                  setPendingConfirm(null);
                  setModalError(null);
                  setModalNotice(null);
                }}
                className="p-1.5 text-[#5C5C58] hover:text-[#242424] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalError && (
              <div
                role="alert"
                className="mx-5 mt-4 p-3 text-xs font-medium text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/40 rounded-md flex items-start justify-between gap-3"
              >
                <span>{modalError}</span>
                <button
                  type="button"
                  onClick={() => setModalError(null)}
                  className="text-[#B91C1C] hover:underline shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}
            {modalNotice && (
              <div
                role="status"
                className="mx-5 mt-4 p-3 text-xs font-medium text-[#1E822C] bg-[#F0FDF4] border border-[#25A937]/40 rounded-md flex items-start justify-between gap-3"
              >
                <span>{modalNotice}</span>
                <button
                  type="button"
                  onClick={() => setModalNotice(null)}
                  className="text-[#1E822C] hover:underline shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {detailApp && (
              <div className="p-5 sm:p-6 space-y-6 text-xs">
                {/* Identity + Register Verification */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
                  <div className="md:col-span-3">
                    <div className="aspect-square border border-[#E5E5E2] rounded-lg overflow-hidden bg-[#F7F7F5]">
                      {detailApp.photoUrl ? (
                        <img
                          src={detailApp.photoUrl}
                          alt={detailApp.fullName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                          style={
                            detailApp.photoPosition
                              ? {
                                  objectPosition: `${detailApp.photoPosition.x}% ${detailApp.photoPosition.y}%`,
                                  transform: `scale(${detailApp.photoPosition.zoom})`,
                                }
                              : undefined
                          }
                        />
                      ) : (
                        <CandidatePortrait
                          name={detailApp.fullName}
                          departmentCode={detailApp.departmentCode}
                          photoUrl={null}
                          aspect="square"
                          size="md"
                        />
                      )}
                    </div>
                  </div>
                  <div className="md:col-span-5 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusText
                        tone={statusTone(detailApp.status)}
                        label={detailApp.status.replace(/_/g, ' ').toUpperCase()}
                      />
                      {detailApp.status === 'approved' && (
                        <StatusText
                          tone={detailApp.isPublished ? 'success' : 'neutral'}
                          label={detailApp.isPublished ? 'Published Publicly' : 'Not Yet Published'}
                        />
                      )}
                    </div>
                    <p className="font-mono text-[#242424] pt-1">Matric: {detailApp.matricNumber}</p>
                    <p className="text-[#5C5C58]">
                      {detailApp.departmentName} ({detailApp.departmentCode}) · {detailApp.academicLevel}L
                    </p>
                    <p className="text-[#5C5C58]">Email: {detailApp.email}</p>
                    <p className="text-[#5C5C58] font-mono">Phone: {detailApp.phone}</p>
                    <p className="text-[#5C5C58]">
                      Declaration accepted:{' '}
                      <strong>{detailApp.declarationAccepted ? 'Yes' : 'No'}</strong> · Revisions:{' '}
                      <strong className="font-mono">{detailApp.revisionCount ?? 0}</strong>
                    </p>
                  </div>

                  {regCheck && (
                    <div className="md:col-span-4 bg-[#F7F7F5] border border-[#E5E5E2] rounded-lg p-3.5 space-y-1.5">
                      <p className="font-bold text-[#242424] flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#25A937]" />
                        Official Register Match
                      </p>
                      {[
                        ['In student register', regCheck.foundInRegister],
                        ['Engineering Faculty', regCheck.facultyMatches],
                        ['Department matches', regCheck.departmentMatches],
                        ['Level matches', regCheck.levelMatches],
                        ['Meets position min level', regCheck.meetsMinLevel],
                      ].map(([label, ok]) => (
                        <div key={label as string} className="flex justify-between">
                          <span className="text-[#5C5C58]">{label as string}</span>
                          <StatusText tone={ok ? 'success' : 'danger'} label={ok ? 'OK' : 'Fail'} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Biography & Manifesto Content */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-[#E5E5E2] pt-4">
                  <div className="space-y-1.5">
                    <h3 className="font-bold text-[#242424] uppercase">Biography</h3>
                    <p className="text-[#5C5C58] whitespace-pre-line leading-relaxed">{detailApp.biography}</p>
                    {detailApp.educationalBackground && (
                      <p className="text-[#5C5C58] pt-1">
                        <strong className="text-[#242424]">Education:</strong> {detailApp.educationalBackground}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="font-bold text-[#242424] uppercase">Leadership & Achievements</h3>
                    <p className="text-[#5C5C58] whitespace-pre-line leading-relaxed">
                      {detailApp.leadershipExperience || '—'}
                    </p>
                    {detailApp.achievements && detailApp.achievements.length > 0 && (
                      <ul className="list-disc pl-4 text-[#5C5C58] space-y-0.5 pt-1">
                        {detailApp.achievements.map((a, i) => (
                          <li key={i}>{a}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                <div className="border-t border-[#E5E5E2] pt-4 space-y-2">
                  <h3 className="font-bold text-[#242424] uppercase">Manifesto & Initiatives</h3>
                  {detailApp.campaignStatement && (
                    <p className="italic text-[#242424]">“{detailApp.campaignStatement}”</p>
                  )}
                  <p className="text-[#5C5C58] whitespace-pre-line leading-relaxed">{detailApp.manifestoFull}</p>
                  {detailApp.proposedPlans.length > 0 && (
                    <ul className="list-disc pl-5 text-[#242424] space-y-0.5 pt-1">
                      {detailApp.proposedPlans.map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Registration Officer Completeness Flag */}
                {can('flag_candidate_applications') && (
                  <div className="border border-[#E5E5E2] rounded-lg p-4 space-y-2 bg-[#F7F7F5]">
                    <p className="font-bold text-[#242424] flex items-center gap-1.5">
                      <Flag className="w-3.5 h-3.5 text-[#E7742B]" />
                      Registration Completeness Flag (Internal)
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        value={flagNote}
                        onChange={(e) => setFlagNote(e.target.value)}
                        placeholder="Note missing document, photo, or discrepancy…"
                        className="flex-1 px-3 py-1.5 bg-white border border-[#E5E5E2] rounded-md"
                      />
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleToggleFlag(true)}
                        className="px-3 py-1.5 font-semibold text-[#92400E] border border-[#D97706]/50 bg-[#FFFBEB] rounded-md cursor-pointer"
                      >
                        Flag Missing Info
                      </button>
                      {detailApp.completenessFlagged && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => handleToggleFlag(false)}
                          className="px-3 py-1.5 font-medium border border-[#E5E5E2] bg-white rounded-md cursor-pointer"
                        >
                          Clear Flag
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Candidate Review Decision Controls */}
                {can('review_candidates') && (
                  <div className="border border-[#E5E5E2] rounded-lg p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-bold text-[#242424]">Committee Decision & Feedback</h3>
                      {detailApp.status === 'approved' && can('publish_candidates') && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => handlePublishSingle(detailApp.id, !detailApp.isPublished)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold rounded-md cursor-pointer ${
                            detailApp.isPublished
                              ? 'border border-[#E5E5E2] text-[#242424]'
                              : 'bg-[#25A937] text-white'
                          }`}
                        >
                          <Globe className="w-3.5 h-3.5" />
                          {detailApp.isPublished ? 'Unpublish Profile' : 'Publish to Public Directory'}
                        </button>
                      )}
                    </div>

                    {election.candidateListLocked && (
                      can('override_locked_candidates') ? (
                        <label className="flex items-start gap-2.5 p-3 bg-[#FFFBEB] border border-[#D97706]/50 rounded-md text-[#92400E] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={overrideLock}
                            onChange={(e) => {
                              setOverrideLock(e.target.checked);
                              if (e.target.checked) setModalError(null);
                            }}
                            className="mt-0.5 accent-[#E7742B] cursor-pointer"
                          />
                          <span>
                            <strong>Candidate list is locked.</strong> Check this box to authorize Chairperson post-lock override (requires a reason of at least 10 characters in the feedback box below).
                          </span>
                        </label>
                      ) : (
                        <div className="p-3 bg-[#FEF2F2] border border-[#B91C1C]/35 rounded-md text-[#991B1B]">
                          <strong>Candidate list is locked.</strong> Only the Election Chairperson or Super Admin can approve, reject, or modify candidates after locking.
                        </div>
                      )
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-medium text-[#242424] mb-1">
                          Candidate-Visible Feedback / Decision Reason
                        </label>
                        <textarea
                          rows={2}
                          value={feedbackText}
                          onChange={(e) => {
                            setFeedbackText(e.target.value);
                            if (modalError) setModalError(null);
                          }}
                          placeholder={
                            election.candidateListLocked
                              ? 'Required for post-lock change (minimum 10 characters).'
                              : 'Visible to the candidate. Required for Reject, Disqualify, or Request Corrections (min 5 chars).'
                          }
                          className="w-full px-3 py-2 border border-[#E5E5E2] rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block font-medium text-[#92400E] mb-1 flex items-center gap-1">
                          <MessageSquareLock className="w-3.5 h-3.5" />
                          Internal Reviewer Note (Never shown to candidate)
                        </label>
                        <textarea
                          rows={2}
                          value={internalNoteText}
                          onChange={(e) => setInternalNoteText(e.target.value)}
                          placeholder="Optional private committee note stored with this decision."
                          className="w-full px-3 py-2 border border-[#D97706]/35 bg-[#FFFBEB]/40 rounded-md"
                        />
                      </div>
                    </div>

                    {modalError && (
                      <div
                        role="alert"
                        className="p-3 text-xs font-medium text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/40 rounded-md"
                      >
                        {modalError}
                      </div>
                    )}

                    {pendingConfirm ? (
                      <div className="p-3.5 bg-[#FEF2F2] border border-[#B91C1C]/40 rounded-md space-y-3">
                        <p className="text-[#242424]">
                          Confirm decision:{' '}
                          <strong className="uppercase">{pendingConfirm.replace(/_/g, ' ')}</strong> for{' '}
                          <strong>{detailApp.fullName}</strong>?
                        </p>
                        {election.candidateListLocked && can('override_locked_candidates') && !overrideLock && (
                          <label className="flex items-start gap-2 p-2.5 bg-[#FFFBEB] border border-[#D97706]/50 rounded text-[#92400E] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={overrideLock}
                              onChange={(e) => {
                                setOverrideLock(e.target.checked);
                                if (e.target.checked) setModalError(null);
                              }}
                              className="mt-0.5 accent-[#E7742B] cursor-pointer"
                            />
                            <span>
                              Confirm post-lock override (required because the candidate list is locked; reason must be 10+ chars).
                            </span>
                          </label>
                        )}
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => {
                              setPendingConfirm(null);
                              setModalError(null);
                            }}
                            className="px-3 py-1.5 bg-white border border-[#E5E5E2] rounded-md cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void executeReviewAction(pendingConfirm)}
                            className={`px-4 py-1.5 font-semibold text-white disabled:opacity-60 rounded-md cursor-pointer ${
                              pendingConfirm === 'rejected' || pendingConfirm === 'disqualified'
                                ? 'bg-[#B91C1C] hover:bg-[#991B1B]'
                                : pendingConfirm === 'approved'
                                  ? 'bg-[#25A937] hover:bg-[#1E822C]'
                                  : 'bg-[#242424] hover:bg-black'
                            }`}
                          >
                            {submitting
                              ? 'Saving…'
                              : pendingConfirm === 'rejected'
                                ? 'Confirm Reject'
                                : pendingConfirm === 'disqualified'
                                  ? 'Confirm Disqualify'
                                  : pendingConfirm === 'approved'
                                    ? 'Confirm Approve & Publish'
                                    : 'Confirm Action'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => {
                            setModalError(null);
                            setPendingConfirm('approved');
                          }}
                          className="px-3.5 py-2 font-semibold text-white bg-[#25A937] hover:bg-[#1E822C] disabled:opacity-60 rounded-md cursor-pointer"
                        >
                          Approve &amp; Publish
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => {
                            setModalError(null);
                            setPendingConfirm('request_correction');
                          }}
                          className="px-3.5 py-2 font-semibold text-[#92400E] border border-[#D97706]/50 bg-[#FFFBEB] disabled:opacity-60 rounded-md cursor-pointer"
                        >
                          Request Corrections
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => {
                            setModalError(null);
                            setPendingConfirm('pending_review');
                          }}
                          className="px-3 py-2 font-medium border border-[#E5E5E2] disabled:opacity-60 rounded-md cursor-pointer"
                        >
                          Mark Pending Review
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => {
                            setModalError(null);
                            setPendingConfirm('rejected');
                          }}
                          className="px-3.5 py-2 font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-60 rounded-md cursor-pointer"
                        >
                          Reject
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => {
                            setModalError(null);
                            setPendingConfirm('disqualified');
                          }}
                          className="px-3 py-2 font-semibold text-[#7F1D1D] border border-[#B91C1C]/40 hover:bg-[#FEF2F2] disabled:opacity-60 rounded-md cursor-pointer"
                        >
                          Disqualify
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => openDeleteModal(detailApp, feedbackText)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 font-semibold text-[#B91C1C] border border-[#B91C1C]/45 bg-[#FEF2F2] hover:bg-[#FEE2E2] disabled:opacity-60 rounded-md cursor-pointer sm:ml-auto"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete Application
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Standalone Internal Note */}
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    value={standaloneNote}
                    onChange={(e) => setStandaloneNote(e.target.value)}
                    placeholder="Add standalone internal committee note (private)…"
                    className="flex-1 px-3 py-1.5 border border-[#E5E5E2] rounded-md"
                  />
                  <button
                    type="button"
                    disabled={submitting || standaloneNote.trim().length < 3}
                    onClick={handleAddInternalNote}
                    className="px-3.5 py-1.5 font-medium bg-[#242424] text-white rounded-md disabled:opacity-40 cursor-pointer"
                  >
                    Save Internal Note
                  </button>
                </div>

                {/* History & Revisions */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-[#E5E5E2] pt-4">
                  <div className="space-y-2">
                    <h3 className="font-bold text-[#242424] uppercase">
                      Audit Review History ({detailApp.reviewHistory?.length ?? 0})
                    </h3>
                    <div className="divide-y divide-[#E5E5E2] border border-[#E5E5E2] rounded-md max-h-56 overflow-y-auto">
                      {(detailApp.reviewHistory ?? []).map((ev) => (
                        <div key={ev.id} className="p-2.5 space-y-0.5">
                          <div className="flex justify-between gap-2">
                            <span className="font-semibold text-[#242424]">
                              {ev.action.replace(/_/g, ' ')} · {ev.reviewerName}
                            </span>
                            <span className="font-mono text-[10px] text-[#5C5C58]">
                              {formatDateTime(ev.createdAt)}
                            </span>
                          </div>
                          {ev.candidateFeedback && (
                            <p className="text-[#5C5C58]">Public feedback: {ev.candidateFeedback}</p>
                          )}
                          {ev.internalNote && (
                            <p className="text-[#92400E] bg-[#FFFBEB] px-2 py-1 rounded">
                              Internal: {ev.internalNote}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h3 className="font-bold text-[#242424] uppercase">
                      Preserved Submission Revisions ({detailApp.revisions?.length ?? 0})
                    </h3>
                    <div className="divide-y divide-[#E5E5E2] border border-[#E5E5E2] rounded-md max-h-56 overflow-y-auto">
                      {(detailApp.revisions ?? []).map((rev) => (
                        <div key={rev.id} className="p-2.5 space-y-0.5">
                          <div className="flex justify-between gap-2">
                            <span className="font-semibold text-[#242424]">
                              Revision v{rev.revisionNumber}
                            </span>
                            <span className="font-mono text-[10px] text-[#5C5C58]">
                              {formatDateTime(rev.createdAt)}
                            </span>
                          </div>
                          <p className="text-[#5C5C58]">{rev.changeSummary}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Lock Confirmation Modal */}
      {lockConfirmOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5E5E2] rounded-lg max-w-md w-full p-6 space-y-4">
            <h2 className="text-base font-bold text-[#242424]">Lock Final Approved Candidate List?</h2>
            <p className="text-xs text-[#5C5C58]">
              Locking prevents unauthorized edits or new applications and records an immutable SHA-256 hashed snapshot of all approved candidates.
            </p>
            <div>
              <label className="block text-xs font-medium text-[#242424] mb-1">Snapshot Notes (optional)</label>
              <input
                value={lockNotes}
                onChange={(e) => setLockNotes(e.target.value)}
                placeholder="e.g. Final cleared list ratified by Committee meeting"
                className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLockConfirmOpen(false)}
                className="px-3.5 py-2 text-xs font-medium border border-[#E5E5E2] rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleLockToggle(true)}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#242424] rounded-md cursor-pointer"
              >
                {submitting ? 'Locking…' : 'Confirm Lock & Snapshot'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Candidate Application Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[60] bg-black/55 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-[#E5E5E2] rounded-lg max-w-lg w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-mono text-[11px] text-[#B91C1C] font-semibold uppercase">
                  Permanent Deletion · Audit Logged
                </p>
                <h2 className="text-base font-bold text-[#242424] mt-0.5">
                  Delete Candidate Application?
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close delete dialog"
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteError(null);
                }}
                className="p-1 text-[#5C5C58] hover:text-[#242424] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-[#F7F7F5] border border-[#E5E5E2] rounded-md text-xs space-y-0.5">
              <p className="font-semibold text-[#242424]">
                {deleteTarget.fullName} — {deleteTarget.positionTitle}
              </p>
              <p className="font-mono text-[#5C5C58]">
                {deleteTarget.matricNumber} · {deleteTarget.applicationReference}
              </p>
              <p className="text-[#5C5C58]">
                Current status:{' '}
                <strong className="capitalize">{deleteTarget.status.replace(/_/g, ' ')}</strong>
                {deleteTarget.isPublished ? ' (Currently published publicly)' : ''}
              </p>
            </div>

            <p className="text-xs text-[#5C5C58]">
              This permanently removes the candidate application and removes them from the public Candidates Directory if published. Your written reason will be saved in the audit log and sent to the applicant.
            </p>

            {election.candidateListLocked && (
              can('override_locked_candidates') ? (
                <label className="flex items-start gap-2.5 p-3 bg-[#FFFBEB] border border-[#D97706]/50 rounded-md text-xs text-[#92400E] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={deleteOverrideLock}
                    onChange={(e) => {
                      setDeleteOverrideLock(e.target.checked);
                      if (e.target.checked) setDeleteError(null);
                    }}
                    className="mt-0.5 accent-[#E7742B] cursor-pointer"
                  />
                  <span>
                    <strong>Candidate list is locked.</strong> Check to authorize Chairperson post-lock override (requires a written reason of at least 10 characters).
                  </span>
                </label>
              ) : (
                <div className="p-3 bg-[#FEF2F2] border border-[#B91C1C]/35 rounded-md text-xs text-[#991B1B]">
                  <strong>Candidate list is locked.</strong> Only the Election Chairperson or Super Admin can delete candidate applications after locking.
                </div>
              )
            )}

            <div>
              <label className="block text-xs font-medium text-[#242424] mb-1">
                Reason for Deletion <span className="text-[#B91C1C]">*</span>
              </label>
              <textarea
                rows={3}
                value={deleteReason}
                onChange={(e) => {
                  setDeleteReason(e.target.value);
                  if (deleteError) setDeleteError(null);
                }}
                placeholder={
                  election.candidateListLocked
                    ? 'Explain why this application is being deleted after locking (minimum 10 characters).'
                    : 'Explain why this application is being deleted (minimum 6 characters).'
                }
                className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md"
              />
              <p className="text-[11px] text-[#5C5C58] mt-1">
                Minimum {election.candidateListLocked ? 10 : 6} characters required ({deleteReason.trim().length} entered).
              </p>
            </div>

            {deleteError && (
              <div
                role="alert"
                className="p-3 text-xs font-medium text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/40 rounded-md"
              >
                {deleteError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteError(null);
                }}
                className="px-3.5 py-2 text-xs font-medium bg-white border border-[#E5E5E2] rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  submitting ||
                  (election.candidateListLocked && !can('override_locked_candidates'))
                }
                onClick={() => void executeDeleteApplication()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-50 rounded-md cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {submitting ? 'Deleting…' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
