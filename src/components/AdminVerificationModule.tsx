import { AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert, ShieldCheck, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { StatusText } from './Brand.tsx';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import type { AdminVerificationDashboardPayload, Department } from '../shared/types.ts';

export function AdminVerificationModule({
  electionId,
  departments,
  permissions,
  onError,
  onNotice,
}: {
  electionId: string;
  departments: Department[];
  permissions: Set<string>;
  onError: (msg: string | null) => void;
  onNotice: (msg: string | null) => void;
}) {
  const [data, setData] = useState<AdminVerificationDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState<'overview' | 'records' | 'reviews' | 'providers' | 'events'>('overview');

  // Filters
  const [query, setQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [levelFilter, setLevelFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // Modal for credential management (suspend / reinstate / revoke / authorize_recovery)
  const [actionTarget, setActionTarget] = useState<{
    studentId: string;
    fullName: string;
    matricNumber: string;
    publicCredentialId: string | null;
    credentialStatus: string | null;
    action: 'suspend' | 'reinstate' | 'revoke' | 'authorize_recovery';
  } | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [submittingAction, setSubmittingAction] = useState(false);

  // Manual review reasons
  const [reviewReasons, setReviewReasons] = useState<Record<string, string>>({});
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const canManageCreds = permissions.has('manage_credentials');
  const canRecover = permissions.has('manage_credentials') || permissions.has('recover_voting_code');
  const canResolveReviews = permissions.has('resolve_verification_reviews');
  const canPurge = permissions.has('manage_system');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ electionId });
      if (query.trim()) params.set('q', query.trim());
      if (deptFilter) params.set('departmentId', deptFilter);
      if (levelFilter) params.set('level', levelFilter);
      if (statusFilter) params.set('status', statusFilter);
      const res = await apiFetch<AdminVerificationDashboardPayload>(
        `/api/admin/verification/dashboard?${params}`
      );
      setData(res);
      onError(null);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to load verification dashboard.');
    } finally {
      setLoading(false);
    }
  }, [electionId, query, deptFilter, levelFilter, statusFilter, onError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCredentialAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionTarget || submittingAction) return;
    setSubmittingAction(true);
    onError(null);
    onNotice(null);
    try {
      const res = await apiFetch<{ message: string }>(
        `/api/admin/verification/credentials/${encodeURIComponent(actionTarget.studentId)}`,
        {
          method: 'POST',
          body: {
            electionId,
            action: actionTarget.action,
            reason: actionReason,
          },
        }
      );
      onNotice(res.message);
      setActionTarget(null);
      setActionReason('');
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Credential action failed.');
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleResolveReview = async (reviewId: string, decision: 'approved' | 'rejected') => {
    const reason = (reviewReasons[reviewId] || '').trim();
    if (reason.length < 8) {
      onError('Provide a documented audit reason (at least 8 characters) before resolving a manual review.');
      return;
    }
    setResolvingId(reviewId);
    onError(null);
    onNotice(null);
    try {
      await apiFetch(`/api/admin/verification/manual-reviews/${encodeURIComponent(reviewId)}`, {
        method: 'POST',
        body: { decision, reason },
      });
      onNotice(`Manual verification review ${reviewId} marked ${decision}. Provider result remains untouched.`);
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to resolve manual review.');
    } finally {
      setResolvingId(null);
    }
  };

  const handlePurgeExpired = async () => {
    onError(null);
    onNotice(null);
    try {
      const res = await apiFetch<{ purgedCount: number }>('/api/admin/biometrics/purge-expired', {
        method: 'POST',
      });
      onNotice(`NDPA retention sweep complete: ${res.purgedCount} expired biometric reference(s) purged.`);
      await loadData();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to execute retention sweep.');
    }
  };

  if (loading && !data) {
    return (
      <div className="bg-white border border-[#E5E5E2] rounded-lg p-8 text-sm text-[#5C5C58]">
        Loading verification & credential monitoring dashboard…
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs text-[#5C5C58]">
            {data.election.title} · {data.election.academicSession} · Restricted Monitoring View
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-[#242424] mt-0.5">
            Facial Verification & Voting Credentials
          </h1>
          <p className="text-xs text-[#5C5C58] mt-1">
            Zero plaintext credentials, zero hashes, and zero raw facial images or templates are exposed to administrators.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          {canPurge && (
            <button
              type="button"
              onClick={handlePurgeExpired}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-[#E5E5E2] hover:border-[#242424] rounded-md cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Purge Expired Biometrics
            </button>
          )}
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#242424] rounded-md cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {!data.votingCodePepperConfigured && (
        <div className="bg-[#FFF7F2] border border-[#E7742B] rounded-lg p-4 flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 text-[#C85A17] shrink-0 mt-0.5" />
          <div className="text-xs text-[#242424]">
            <p className="font-semibold">
              Voting Credential Issuance Fail-Closed (<code className="font-mono">VOTING_CODE_PEPPER</code> Not Configured)
            </p>
            <p className="text-[#5C5C58] mt-0.5">
              Set a high-entropy server-side <code className="font-mono text-[#242424]">VOTING_CODE_PEPPER</code> environment variable (minimum 32 random characters) before issuing, recovering, or validating voting credentials. Public pages, candidate reviews, and student register management remain fully operational.
            </p>
          </div>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5 p-1 bg-white border border-[#E5E5E2] rounded-lg w-fit">
        {[
          ['overview', 'Metrics & Breakdown'],
          ['records', `Student Records (${data.records.length})`],
          ['reviews', `Manual Reviews (${data.metrics.pendingManualReviews})`],
          ['providers', 'Provider Evaluation'],
          ['events', 'Audit & Security Events'],
        ].map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setSubTab(k as typeof subTab)}
            className={`px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
              subTab === k ? 'bg-[#242424] text-white font-semibold' : 'text-[#5C5C58] hover:text-[#242424]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Total Accredited', value: data.metrics.totalAccredited, tone: 'text-[#242424]' },
          { label: 'Successfully Verified', value: data.metrics.successfullyVerified, tone: 'text-[#25A937]' },
          { label: 'Requiring Verification', value: data.metrics.requiringFacialVerification, tone: 'text-[#E7742B]' },
          { label: 'Failed Attempts', value: data.metrics.failedAttempts, tone: 'text-[#B91C1C]' },
          { label: 'Pending Manual Reviews', value: data.metrics.pendingManualReviews, tone: 'text-[#92400E]' },
          { label: 'Active Credentials', value: data.metrics.activeCredentials, tone: 'text-[#25A937]' },
          { label: 'Total Credentials Issued', value: data.metrics.credentialsIssued, tone: 'text-[#242424]' },
          { label: 'Suspended / Revoked', value: data.metrics.suspendedOrRevokedCredentials, tone: 'text-[#B91C1C]' },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white border border-[#E5E5E2] rounded-lg p-4">
            <p className="text-xs text-[#5C5C58]">{kpi.label}</p>
            <p className={`mt-1 text-2xl font-bold font-mono tabular-nums ${kpi.tone}`}>
              {kpi.value}
            </p>
          </div>
        ))}
      </div>

      {/* TAB 1: OVERVIEW BREAKDOWNS */}
      {subTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-white border border-[#E5E5E2] rounded-lg p-6">
            <h2 className="text-sm font-bold text-[#242424] mb-4">Verification by Department</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E5E2] text-[#5C5C58]">
                    <th className="py-2 pr-3 font-medium">Dept</th>
                    <th className="py-2 px-2 font-medium text-right">Accred.</th>
                    <th className="py-2 px-2 font-medium text-right">Verified</th>
                    <th className="py-2 px-2 font-medium text-right">Active Cred.</th>
                    <th className="py-2 pl-2 font-medium text-right">Done</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E2] font-mono tabular-nums">
                  {data.byDepartment.map((d) => (
                    <tr key={d.departmentId}>
                      <td className="py-2.5 pr-3 font-sans font-medium text-[#242424]">
                        {d.code} · <span className="text-[#5C5C58] font-normal">{d.name}</span>
                      </td>
                      <td className="py-2.5 px-2 text-right">{d.accredited}</td>
                      <td className="py-2.5 px-2 text-right text-[#25A937]">{d.verified}</td>
                      <td className="py-2.5 px-2 text-right">{d.credentialsActive}</td>
                      <td className="py-2.5 pl-2 text-right">{d.completionPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bg-white border border-[#E5E5E2] rounded-lg p-6">
            <h2 className="text-sm font-bold text-[#242424] mb-4">Verification by Academic Level</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E5E2] text-[#5C5C58]">
                    <th className="py-2 pr-3 font-medium">Level</th>
                    <th className="py-2 px-2 font-medium text-right">Accredited</th>
                    <th className="py-2 px-2 font-medium text-right">Verified</th>
                    <th className="py-2 px-2 font-medium text-right">Active Cred.</th>
                    <th className="py-2 pl-2 font-medium text-right">Completion</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E2] font-mono tabular-nums">
                  {data.byLevel.map((l) => (
                    <tr key={l.level}>
                      <td className="py-2.5 pr-3 font-semibold text-[#242424]">{l.level}L</td>
                      <td className="py-2.5 px-2 text-right">{l.accredited}</td>
                      <td className="py-2.5 px-2 text-right text-[#25A937]">{l.verified}</td>
                      <td className="py-2.5 px-2 text-right">{l.credentialsActive}</td>
                      <td className="py-2.5 pl-2 text-right">{l.completionPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: STUDENT VERIFICATION & CREDENTIAL RECORDS */}
      {subTab === 'records' && (
        <section className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, matric, or CRD ref…"
              className="px-3 py-2 text-xs border border-[#E5E5E2] rounded-md"
            />
            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-[#E5E5E2] rounded-md bg-white"
            >
              <option value="">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} — {d.name}
                </option>
              ))}
            </select>
            <select
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-[#E5E5E2] rounded-md bg-white"
            >
              <option value="">All Levels</option>
              {[100, 200, 300, 400, 500].map((l) => (
                <option key={l} value={String(l)}>
                  {l}L
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-[#E5E5E2] rounded-md bg-white"
            >
              <option value="">All Verification States</option>
              <option value="verified">Verified</option>
              <option value="accredited_pending_verification">Accredited · Pending Verification</option>
              <option value="requires_manual_review">Requires Manual Review</option>
              <option value="failed">Failed</option>
              <option value="suspended_or_revoked">Suspended / Revoked Credential</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E5E5E2] text-[#5C5C58]">
                  <th className="py-2 pr-3 font-medium">Student</th>
                  <th className="py-2 px-2 font-medium">Dept / Lvl</th>
                  <th className="py-2 px-2 font-medium">Accreditation</th>
                  <th className="py-2 px-2 font-medium">Facial Verify</th>
                  <th className="py-2 px-2 font-medium">Credential Ref</th>
                  <th className="py-2 pl-2 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5E2]">
                {data.records.map((r) => (
                  <tr key={r.studentId}>
                    <td className="py-2.5 pr-3">
                      <p className="font-semibold text-[#242424]">{r.fullName}</p>
                      <p className="font-mono text-[11px] text-[#5C5C58]">{r.matricNumber}</p>
                    </td>
                    <td className="py-2.5 px-2 font-mono">
                      {r.departmentCode} · {r.academicLevel}L
                    </td>
                    <td className="py-2.5 px-2">
                      <StatusText
                        tone={r.accreditationStatus === 'accredited' ? 'success' : 'neutral'}
                        label={r.accreditationStatus.replace(/_/g, ' ')}
                      />
                    </td>
                    <td className="py-2.5 px-2">
                      <StatusText
                        tone={
                          r.verificationStatus === 'verified'
                            ? 'success'
                            : r.verificationStatus === 'failed'
                              ? 'danger'
                              : r.verificationStatus === 'requires_manual_review'
                                ? 'warning'
                                : 'neutral'
                        }
                        label={r.verificationStatus.replace(/_/g, ' ')}
                      />
                    </td>
                    <td className="py-2.5 px-2">
                      {r.publicCredentialId ? (
                        <div>
                          <p className="font-mono text-[11px] text-[#242424]">{r.publicCredentialId}</p>
                          <StatusText
                            tone={
                              r.credentialStatus === 'active'
                                ? 'success'
                                : r.credentialStatus === 'revoked'
                                  ? 'danger'
                                  : 'warning'
                            }
                            label={r.credentialStatus ?? 'unknown'}
                          />
                        </div>
                      ) : (
                        <span className="text-[#5C5C58]">None</span>
                      )}
                    </td>
                    <td className="py-2.5 pl-2 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {canManageCreds && r.credentialStatus === 'active' && (
                          <button
                            type="button"
                            onClick={() =>
                              setActionTarget({
                                studentId: r.studentId,
                                fullName: r.fullName,
                                matricNumber: r.matricNumber,
                                publicCredentialId: r.publicCredentialId,
                                credentialStatus: r.credentialStatus,
                                action: 'suspend',
                              })
                            }
                            className="px-2 py-1 text-[11px] border border-[#E5E5E2] hover:border-[#92400E] rounded cursor-pointer"
                          >
                            Suspend
                          </button>
                        )}
                        {canManageCreds && r.credentialStatus === 'suspended' && (
                          <button
                            type="button"
                            onClick={() =>
                              setActionTarget({
                                studentId: r.studentId,
                                fullName: r.fullName,
                                matricNumber: r.matricNumber,
                                publicCredentialId: r.publicCredentialId,
                                credentialStatus: r.credentialStatus,
                                action: 'reinstate',
                              })
                            }
                            className="px-2 py-1 text-[11px] border border-[#25A937] text-[#1E822C] rounded cursor-pointer"
                          >
                            Reinstate
                          </button>
                        )}
                        {canManageCreds &&
                          (r.credentialStatus === 'active' || r.credentialStatus === 'suspended') && (
                            <button
                              type="button"
                              onClick={() =>
                                setActionTarget({
                                  studentId: r.studentId,
                                  fullName: r.fullName,
                                  matricNumber: r.matricNumber,
                                  publicCredentialId: r.publicCredentialId,
                                  credentialStatus: r.credentialStatus,
                                  action: 'revoke',
                                })
                              }
                              className="px-2 py-1 text-[11px] border border-[#B91C1C]/40 text-[#B91C1C] rounded cursor-pointer"
                            >
                              Revoke
                            </button>
                          )}
                        {canRecover && r.accreditationStatus === 'accredited' && (
                          <button
                            type="button"
                            onClick={() =>
                              setActionTarget({
                                studentId: r.studentId,
                                fullName: r.fullName,
                                matricNumber: r.matricNumber,
                                publicCredentialId: r.publicCredentialId,
                                credentialStatus: r.credentialStatus,
                                action: 'authorize_recovery',
                              })
                            }
                            className="px-2 py-1 text-[11px] bg-[#242424] text-white rounded cursor-pointer"
                          >
                            Authorize Recovery
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 3: MANUAL VERIFICATION REVIEWS */}
      {subTab === 'reviews' && (
        <section className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-4">
          <div>
            <h2 className="text-sm font-bold text-[#242424]">Manual Verification Assistance Queue</h2>
            <p className="text-xs text-[#5C5C58] mt-0.5">
              Approving a manual review never modifies the specialist biometric provider&apos;s immutable match outcome; it records a separate, audited committee fallback decision.
            </p>
          </div>
          {data.manualReviews.length === 0 ? (
            <p className="text-xs text-[#5C5C58] py-4">No manual verification review requests yet.</p>
          ) : (
            <div className="space-y-3">
              {data.manualReviews.map((m) => (
                <div key={m.id} className="p-4 border border-[#E5E5E2] rounded-lg space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-[#242424]">{m.studentName}</span> ·{' '}
                      <span className="font-mono">{m.studentMatric}</span> · {m.departmentCode} · {m.academicLevel}L
                    </div>
                    <StatusText
                      tone={m.status === 'approved' ? 'success' : m.status === 'rejected' ? 'danger' : 'warning'}
                      label={m.status}
                    />
                  </div>
                  <p className="text-[#5C5C58]">{m.reason}</p>
                  {m.status === 'pending' && canResolveReviews ? (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <input
                        value={reviewReasons[m.id] || ''}
                        onChange={(e) => setReviewReasons((prev) => ({ ...prev, [m.id]: e.target.value }))}
                        placeholder="Enter documented committee reason (min 8 chars)…"
                        className="flex-1 px-3 py-1.5 text-xs border border-[#E5E5E2] rounded-md"
                      />
                      <button
                        type="button"
                        disabled={resolvingId === m.id}
                        onClick={() => handleResolveReview(m.id, 'approved')}
                        className="px-3 py-1.5 font-semibold text-white bg-[#25A937] rounded-md cursor-pointer"
                      >
                        Approve Fallback
                      </button>
                      <button
                        type="button"
                        disabled={resolvingId === m.id}
                        onClick={() => handleResolveReview(m.id, 'rejected')}
                        className="px-3 py-1.5 font-semibold text-white bg-[#B91C1C] rounded-md cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                  ) : m.reviewedBy ? (
                    <p className="text-[11px] text-[#5C5C58]">
                      Reviewed by {m.reviewedBy} ({m.reviewedRole}) on {formatDateTime(m.reviewedAt)} — {m.reviewReason}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 4: PROVIDER EVALUATION MATRIX */}
      {subTab === 'providers' && (
        <section className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-5">
          <div className="flex items-start gap-3 p-4 rounded-md border border-[#E7742B]/40 bg-[#FFF7F2] text-xs text-[#9A3412]">
            {data.provider.isLiveConfigured ? (
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#25A937]" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <div>
              <p className="font-bold">Active Adapter: {data.provider.displayName}</p>
              <p className="mt-0.5">
                Live Configured: <strong>{data.provider.isLiveConfigured ? 'YES' : 'NO'}</strong> · Mode:{' '}
                <span className="font-mono">{data.provider.mode}</span> · Region: {data.provider.processingRegion}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E5E5E2] text-[#5C5C58]">
                  <th className="py-2 pr-3 font-medium">Candidate Provider</th>
                  <th className="py-2 px-2 font-medium">Liveness / PAD</th>
                  <th className="py-2 px-2 font-medium">Skin Tone & Lighting</th>
                  <th className="py-2 px-2 font-medium">Nigeria & Pricing</th>
                  <th className="py-2 pl-2 font-medium">Compliance Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5E2] align-top">
                {data.providerEvaluationMatrix.map((p) => (
                  <tr key={p.providerKey}>
                    <td className="py-3 pr-3 font-semibold text-[#242424]">{p.displayName}</td>
                    <td className="py-3 px-2 text-[#5C5C58]">{p.livenessAndPad}</td>
                    <td className="py-3 px-2 text-[#5C5C58]">{p.lightingAndSkinTone}</td>
                    <td className="py-3 px-2 text-[#5C5C58]">
                      {p.nigeriaAvailability} · {p.estimatedPricingNote}
                    </td>
                    <td className="py-3 pl-2 text-[#5C5C58]">{p.complianceStatus}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 5: AUDIT & SECURITY EVENTS */}
      {subTab === 'events' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-3">
            <h2 className="text-sm font-bold text-[#242424] flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-[#25A937]" />
              Credential Lifecycle Events
            </h2>
            <div className="divide-y divide-[#E5E5E2] text-xs max-h-96 overflow-y-auto">
              {data.credentialEvents.map((ev) => (
                <div key={ev.id} className="py-2.5 space-y-0.5">
                  <div className="flex justify-between gap-2">
                    <span className="font-mono font-semibold text-[#242424]">{ev.publicCredentialId}</span>
                    <span className="font-mono text-[11px] text-[#5C5C58]">{formatDateTime(ev.createdAt)}</span>
                  </div>
                  <p className="text-[#5C5C58]">
                    <strong>{ev.eventType}</strong> · {ev.studentMatric} ({ev.departmentCode}) — {ev.details}
                  </p>
                </div>
              ))}
            </div>
          </section>

          <section className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-3">
            <h2 className="text-sm font-bold text-[#242424] flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-[#E7742B]" />
              Security & Abuse Monitoring Events
            </h2>
            {data.securityEvents.length === 0 ? (
              <p className="text-xs text-[#5C5C58]">No security events recorded in this session yet.</p>
            ) : (
              <div className="divide-y divide-[#E5E5E2] text-xs max-h-96 overflow-y-auto">
                {data.securityEvents.map((ev) => (
                  <div key={ev.id} className="py-2.5 space-y-0.5">
                    <div className="flex justify-between gap-2">
                      <StatusText
                        tone={ev.severity === 'high' || ev.severity === 'critical' ? 'danger' : 'warning'}
                        label={ev.category}
                      />
                      <span className="font-mono text-[11px] text-[#5C5C58]">{formatDateTime(ev.createdAt)}</span>
                    </div>
                    <p className="text-[#5C5C58]">{ev.summary}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* CREDENTIAL ACTION MODAL */}
      {actionTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleCredentialAction}
            className="bg-white border border-[#E5E5E2] rounded-lg p-6 max-w-md w-full space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#242424] capitalize">
                {actionTarget.action.replace(/_/g, ' ')}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setActionTarget(null);
                  setActionReason('');
                }}
                className="text-[#5C5C58] hover:text-[#242424] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#5C5C58]">
              Student: <strong className="text-[#242424]">{actionTarget.fullName}</strong> (
              <span className="font-mono">{actionTarget.matricNumber}</span>)
              {actionTarget.publicCredentialId ? ` · Ref: ${actionTarget.publicCredentialId}` : ''}
            </p>
            <div>
              <label className="block text-xs font-medium text-[#242424] mb-1">
                Documented Audit Reason (required, min 8 characters)
              </label>
              <textarea
                required
                minLength={8}
                rows={3}
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder="State the verified operational or security justification…"
                className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setActionTarget(null);
                  setActionReason('');
                }}
                className="px-3.5 py-2 text-xs border border-[#E5E5E2] rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingAction || actionReason.trim().length < 8}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] disabled:opacity-50 rounded-md cursor-pointer"
              >
                {submittingAction ? 'Saving…' : 'Confirm & Record Audit Log'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
