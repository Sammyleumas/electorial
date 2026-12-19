import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileText,
  Printer,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { NuesaLogo } from './Brand.tsx';
import { apiFetch, formatDateTime, getSessionToken } from '../lib/api.ts';
import {
  RESULT_REVIEW_STATUS_LABELS,
  type ElectionReportPayload,
  type ResultReviewStatus,
} from '../shared/types.ts';

interface ElectionReportsModuleProps {
  electionId: string;
  canExport: boolean;
  canVerify: boolean;
  canPublish: boolean;
  onRefreshParent: () => Promise<void>;
}

function formatPct(value: number): string {
  if (!Number.isFinite(value)) return '0.0%';
  return `${value.toFixed(1)}%`;
}

export function ElectionReportsModule({
  electionId,
  canExport,
  canVerify,
  canPublish,
  onRefreshParent,
}: ElectionReportsModuleProps) {
  const [report, setReport] = useState<ElectionReportPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [reviewStatus, setReviewStatus] = useState<ResultReviewStatus>('pending_review');
  const [reviewRemarks, setReviewRemarks] = useState('');

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ report: ElectionReportPayload }>(
        `/api/admin/results/${encodeURIComponent(electionId)}/report`
      );
      setReport(res.report);
      if (res.report.review) {
        setReviewStatus(res.report.review.reviewStatus);
        setReviewRemarks(res.report.review.remarks);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load election report.');
    } finally {
      setLoading(false);
    }
  }, [electionId]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const handleDownloadCsv = async () => {
    setBusyAction('csv');
    setError(null);
    setNotice(null);
    try {
      const token = getSessionToken();
      const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await fetch(`/api/admin/results/${encodeURIComponent(electionId)}/export-csv`, {
        headers,
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({ error: 'Failed to export CSV report.' }));
        throw new Error(errBody.error ?? 'Failed to export CSV report.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dept-vote-report-${electionId}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice('CSV report downloaded (Excel & Google Sheets ready) and logged in the audit trail.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV export failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrintPdf = async () => {
    setBusyAction('pdf');
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/admin/results/${encodeURIComponent(electionId)}/pdf-audit`, {
        method: 'POST',
      });
      setNotice('PDF report audit entry recorded. Choose "Save as PDF" in your print dialog.');
      window.setTimeout(() => window.print(), 150);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to log PDF report generation.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('review');
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/admin/results/${encodeURIComponent(electionId)}/review`, {
        method: 'POST',
        body: { reviewStatus, remarks: reviewRemarks },
      });
      setNotice('Administrative result review saved to the audit trail. Vote totals remain untouched.');
      await loadReport();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save result review.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerify = async () => {
    setBusyAction('verify');
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/admin/results/${encodeURIComponent(electionId)}/verify`, {
        method: 'POST',
      });
      setNotice('Election results reconciled and verified.');
      await Promise.all([loadReport(), onRefreshParent()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePublish = async () => {
    setBusyAction('publish');
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/admin/results/${encodeURIComponent(electionId)}/publish`, {
        method: 'POST',
      });
      setNotice('Official results approved and published. Students have been notified.');
      await Promise.all([loadReport(), onRefreshParent()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Publication failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const isClosedOrLater =
    report &&
    ['voting_closed', 'results_under_review', 'results_verified', 'published'].includes(
      report.electionStatus
    );

  return (
    <div className="space-y-6">
      {/* Control Toolbar (hidden in PDF print) */}
      <div className="editorial-card p-5 sm:p-6 space-y-4 no-print">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <FileText className="w-5 h-5 text-[#E7742B]" />
              <h2 className="text-xl font-bold text-[#242424]">Election Reports & Result Review</h2>
              {report && (
                <span
                  className={`text-[11px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-md ${
                    report.published
                      ? 'bg-[#EEF8F0] text-[#1E822C]'
                      : isClosedOrLater
                        ? 'bg-[#FDF2EA] text-[#B45309]'
                        : 'bg-[#F4F4F1] text-[#5C5C58]'
                  }`}
                >
                  {report.electionStatusLabel}
                </span>
              )}
            </div>
            <p className="text-sm text-[#5C5C58]">
              Generate official CSV and printable PDF election reports from authoritative ballot totals. Zero voter identities or individual choices are ever exported.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadReport()}
              disabled={loading}
              className="px-4 min-h-[42px] text-xs font-semibold text-[#242424] bg-[#F4F4F1] hover:bg-[#EAEAE5] rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {canExport && (
              <>
                <button
                  type="button"
                  onClick={() => void handleDownloadCsv()}
                  disabled={busyAction !== null || !report}
                  className="px-4 min-h-[42px] text-xs font-semibold text-[#242424] bg-[#EEF8F0] hover:bg-[#DCF1E1] rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-3.5 h-3.5 text-[#1E822C]" />
                  {busyAction === 'csv' ? 'Exporting…' : 'Download CSV'}
                </button>
                <button
                  type="button"
                  onClick={() => void handlePrintPdf()}
                  disabled={busyAction !== null || !report}
                  className="px-4 min-h-[42px] text-xs font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {busyAction === 'pdf' ? 'Preparing…' : 'Print / Save PDF'}
                </button>
              </>
            )}
          </div>
        </div>

        {!isClosedOrLater && report && (
          <div className="p-3.5 bg-[#FDF2EA] rounded-xl text-xs sm:text-sm text-[#9A3412] flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Voting is currently open. Final report verification and official publication become available after an administrator closes the voting window.
            </span>
          </div>
        )}

        {error && (
          <div role="alert" className="p-3.5 text-sm text-[#B91C1C] bg-[#FEF2F2] rounded-xl">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="p-3.5 text-sm text-[#1E822C] bg-[#EEF8F0] rounded-xl">
            {notice}
          </div>
        )}

        {/* Official Verification & Publication Actions */}
        {isClosedOrLater && report && (canVerify || canPublish) && (
          <div className="flex flex-wrap items-center gap-3 pt-2">
            {canVerify && !report.verifiedAt && (
              <button
                type="button"
                onClick={() => void handleVerify()}
                disabled={busyAction !== null || !report.reconciliationMatched}
                className="px-4 min-h-[42px] text-xs font-semibold text-white bg-[#242424] hover:bg-[#3A3A36] rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <ShieldCheck className="w-4 h-4" />
                {busyAction === 'verify' ? 'Verifying…' : 'Verify Reconciled Totals'}
              </button>
            )}
            {canPublish && report.verifiedAt && !report.published && (
              <button
                type="button"
                onClick={() => void handlePublish()}
                disabled={busyAction !== null}
                className="px-4 min-h-[42px] text-xs font-semibold text-white bg-[#25A937] hover:bg-[#1E8C2D] rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                {busyAction === 'publish' ? 'Publishing…' : 'Approve & Publish Official Results'}
              </button>
            )}
            {report.verifiedAt && (
              <span className="text-xs text-[#5C5C58]">
                Verified by <strong>{report.verifiedByName}</strong> on {formatDateTime(report.verifiedAt)}
              </span>
            )}
            {report.published && report.publishedAt && (
              <span className="text-xs text-[#1E822C] font-semibold">
                Published by {report.approvedByName} on {formatDateTime(report.publishedAt)}
              </span>
            )}
          </div>
        )}
      </div>

      {loading && !report && (
        <div className="editorial-card p-10 text-center text-sm text-[#5C5C58]">
          Generating authoritative election report…
        </div>
      )}

      {/* Printable Institutional PDF Election Report */}
      {report && (
        <div className="editorial-card p-6 sm:p-10 space-y-8 print-exact bg-white">
          {/* 1. Institutional Heading */}
          <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 bg-[#FAF9F6] -mx-6 sm:-mx-10 -mt-6 sm:-mt-10 px-6 sm:px-10 pt-6 sm:pt-10 rounded-t-2xl">
            <div className="flex items-center gap-4">
              <NuesaLogo className="w-14 h-14 shrink-0" />
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#E7742B]">
                  DEPT-VOTE · NUESA Faculty of Engineering
                </p>
                <h1 className="text-2xl sm:text-3xl font-extrabold text-[#242424] leading-tight">
                  Official Election Report
                </h1>
                <p className="text-sm text-[#5C5C58] mt-0.5">{report.electionName}</p>
              </div>
            </div>
            <div className="text-xs text-[#5C5C58] space-y-1 sm:text-right">
              <p>
                <strong className="text-[#242424]">Session:</strong> {report.academicSession}
              </p>
              <p>
                <strong className="text-[#242424]">Status:</strong> {report.electionStatusLabel}
              </p>
              <p>
                <strong className="text-[#242424]">Report Date:</strong>{' '}
                {formatDateTime(report.generatedAtIso)}
              </p>
              <p className="font-mono text-[10px]">
                Integrity Hash: {report.reconciliationHash.slice(0, 16)}…
              </p>
            </div>
          </header>

          {/* 2 & 3. Executive Summary & Participation Metrics */}
          <section className="space-y-4 print-avoid-break">
            <h2 className="text-lg font-bold text-[#242424]">Executive Summary</h2>
            <p className="text-sm text-[#5C5C58] leading-relaxed">
              This institutional report compiles authoritative, aggregate-only election results recorded by DEPT-VOTE for <strong>{report.electionName}</strong> ({report.academicSession}). Individual student voting selections are permanently detached from voter participation records and are never exposed in this report.
              {report.published
                ? ' Official results have been verified and approved for public declaration.'
                : ' Note: Entries marked as "Highest Recorded Votes" are NOT officially declared winners until authorized election committee review and declaration rules are satisfied.'}
            </p>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <div className="bg-[#FAF9F6] rounded-xl p-4">
                <p className="text-xs text-[#5C5C58]">Total Registered Students</p>
                <p className="mt-1 font-mono text-2xl font-bold text-[#242424] tabular-nums">
                  {report.totalRegisteredStudents}
                </p>
              </div>
              <div className="bg-[#FAF9F6] rounded-xl p-4">
                <p className="text-xs text-[#5C5C58]">Total Eligible Voters</p>
                <p className="mt-1 font-mono text-2xl font-bold text-[#242424] tabular-nums">
                  {report.totalEligibleVoters}
                </p>
              </div>
              <div className="bg-[#FAF9F6] rounded-xl p-4">
                <p className="text-xs text-[#5C5C58]">Total Ballots Submitted</p>
                <p className="mt-1 font-mono text-2xl font-bold text-[#242424] tabular-nums">
                  {report.totalSubmittedBallots}
                </p>
              </div>
              <div className="bg-[#EEF8F0] rounded-xl p-4">
                <p className="text-xs text-[#1E822C] font-medium">Voter Turnout</p>
                <p className="mt-1 font-mono text-2xl font-bold text-[#1E822C] tabular-nums">
                  {formatPct(report.turnoutPercentage)}
                </p>
              </div>
            </div>
            <div className="text-xs text-[#5C5C58] flex flex-wrap items-center gap-x-6 gap-y-1">
              <span>
                Reconciliation:{' '}
                <strong className={report.reconciliationMatched ? 'text-[#1E822C]' : 'text-[#B91C1C]'}>
                  {report.reconciliationMatched
                    ? `Matched (${report.totalSubmittedBallots} participations = ${report.totalAnonymousBallots} anonymous ballots)`
                    : `Mismatch (${report.totalSubmittedBallots} vs ${report.totalAnonymousBallots})`}
                </strong>
              </span>
              <span>
                Review Status:{' '}
                <strong className="text-[#242424]">
                  {report.review
                    ? RESULT_REVIEW_STATUS_LABELS[report.review.reviewStatus]
                    : 'Pending Review'}
                </strong>
              </span>
            </div>
          </section>

          {/* 4. Position-by-Position Results Tables & Graphical Charts */}
          <section className="space-y-6">
            <h2 className="text-lg font-bold text-[#242424]">Results by Electoral Position</h2>
            {report.positions.map((pos) => (
              <div
                key={pos.positionId}
                className="bg-[#FAF9F6] rounded-2xl p-5 sm:p-6 space-y-4 print-avoid-break"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold uppercase tracking-wide text-[#242424]">
                      {pos.positionTitle}
                    </h3>
                    <p className="text-xs text-[#5C5C58]">
                      {pos.ballotMode === 'uncontested'
                        ? 'Uncontested Position (YES / NO)'
                        : 'Contested Position'}{' '}
                      · {pos.totalValidVotes} valid votes · {pos.abstentionCount} abstentions
                    </p>
                  </div>
                  {pos.isTieOrInconclusive && (
                    <span className="text-xs font-bold text-[#B45309] bg-[#FDF2EA] px-2.5 py-1 rounded-md inline-flex items-center gap-1 self-start">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Flagged for Review
                    </span>
                  )}
                </div>

                {pos.flagNote && (
                  <p className="text-xs font-medium text-[#9A3412] bg-[#FDF2EA] rounded-lg px-3 py-2">
                    {pos.flagNote}
                  </p>
                )}

                {/* Result Table */}
                <div className="overflow-x-auto bg-white rounded-xl">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="bg-[#F4F4F1] text-[#5C5C58] text-[11px] uppercase tracking-wider">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">Rank</th>
                        <th className="py-2.5 px-3 font-semibold">Candidate</th>
                        <th className="py-2.5 px-3 font-semibold">Dept</th>
                        {pos.ballotMode === 'uncontested' ? (
                          <>
                            <th className="py-2.5 px-3 font-semibold text-right">YES</th>
                            <th className="py-2.5 px-3 font-semibold text-right">NO</th>
                          </>
                        ) : (
                          <>
                            <th className="py-2.5 px-3 font-semibold text-right">Votes</th>
                            <th className="py-2.5 px-3 font-semibold text-right">Margin</th>
                          </>
                        )}
                        <th className="py-2.5 px-3 font-semibold text-right">%</th>
                        <th className="py-2.5 px-3 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-transparent">
                      {pos.entries.map((entry, idx) => (
                        <tr
                          key={entry.candidateId}
                          className={idx % 2 === 1 ? 'bg-[#FAF9F6]/60' : 'bg-white'}
                        >
                          <td className="py-2.5 px-3 font-mono font-bold text-[#242424]">
                            #{entry.rank}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-[#242424]">
                            {entry.displayName}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-xs text-[#5C5C58]">
                            {entry.departmentCode}
                          </td>
                          {pos.ballotMode === 'uncontested' ? (
                            <>
                              <td className="py-2.5 px-3 font-mono font-semibold text-right text-[#1E822C] tabular-nums">
                                {entry.yesCount}
                              </td>
                              <td className="py-2.5 px-3 font-mono font-semibold text-right text-[#242424] tabular-nums">
                                {entry.noCount}
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="py-2.5 px-3 font-mono font-semibold text-right text-[#242424] tabular-nums">
                                {entry.voteCount}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-right text-[#5C5C58] tabular-nums">
                                {entry.marginFromNext !== null ? `+${entry.marginFromNext}` : '—'}
                              </td>
                            </>
                          )}
                          <td className="py-2.5 px-3 font-mono font-semibold text-right text-[#242424] tabular-nums">
                            {formatPct(entry.percentage)}
                          </td>
                          <td className="py-2.5 px-3 text-xs font-medium text-[#5C5C58]">
                            {entry.highestVoteLabel}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Graphical Bar Charts */}
                <div className="space-y-2.5 pt-1">
                  {pos.ballotMode === 'uncontested' && pos.entries[0] ? (
                    (() => {
                      const e = pos.entries[0];
                      return (
                        <div className="space-y-2">
                          <div className="space-y-1">
                            <div className="flex justify-between text-xs">
                              <span className="font-bold text-[#1E822C]">YES — {e.displayName}</span>
                              <span className="font-mono font-semibold tabular-nums">
                                {e.yesCount} ({formatPct(e.yesPercentage)})
                              </span>
                            </div>
                            <div className="w-full h-4 bg-[#EAEAE5] rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#25A937] rounded-full print-exact"
                                style={{ width: `${Math.min(100, Math.max(0, e.yesPercentage))}%` }}
                              />
                            </div>
                          </div>
                          <div className="space-y-1">
                            <div className="flex justify-between text-xs">
                              <span className="font-bold text-[#242424]">NO — {e.displayName}</span>
                              <span className="font-mono font-semibold tabular-nums">
                                {e.noCount} ({formatPct(e.noPercentage)})
                              </span>
                            </div>
                            <div className="w-full h-4 bg-[#EAEAE5] rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#242424] rounded-full print-exact"
                                style={{ width: `${Math.min(100, Math.max(0, e.noPercentage))}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })()
                  ) : (
                    pos.entries.map((entry) => (
                      <div key={entry.candidateId} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-semibold text-[#242424]">
                            #{entry.rank} {entry.displayName}
                          </span>
                          <span className="font-mono font-semibold tabular-nums">
                            {entry.voteCount} ({formatPct(entry.percentage)})
                          </span>
                        </div>
                        <div className="w-full h-4 bg-[#EAEAE5] rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full print-exact ${
                              entry.isHighestVote && !entry.isTied
                                ? 'bg-[#E7742B]'
                                : 'bg-[#E7742B]/65'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(0, entry.percentage))}%` }}
                          />
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ))}
          </section>

          {/* 5. Final Summary: Highest-Vote Candidates (distinct from official winner) */}
          <section className="space-y-3 print-avoid-break">
            <h2 className="text-lg font-bold text-[#242424]">
              Highest Recorded Votes Summary
            </h2>
            <p className="text-xs text-[#5C5C58]">
              This table records the highest vote-getter in each position strictly from submitted ballots. Official declaration requires compliance with approved faculty election rules, majority thresholds, and tie-breaking procedures.
            </p>
            <div className="bg-[#FAF9F6] rounded-xl overflow-hidden">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="bg-[#F4F4F1] text-[#5C5C58] text-[11px] uppercase tracking-wider">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Position</th>
                    <th className="py-2.5 px-3 font-semibold">Highest Recorded Result</th>
                    <th className="py-2.5 px-3 font-semibold">Declaration Status</th>
                  </tr>
                </thead>
                <tbody>
                  {report.positions.map((pos, idx) => (
                    <tr key={pos.positionId} className={idx % 2 === 1 ? 'bg-white/70' : ''}>
                      <td className="py-2.5 px-3 font-bold text-[#242424]">{pos.positionTitle}</td>
                      <td className="py-2.5 px-3 text-[#242424]">{pos.highestVoteSummary}</td>
                      <td className="py-2.5 px-3 text-xs font-semibold text-[#5C5C58]">
                        {pos.isTieOrInconclusive
                          ? 'Tie / Inconclusive — Review Required'
                          : report.published
                            ? 'Officially Declared'
                            : 'Pending Official Declaration'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 6. Authorized Officials' Signatures & Remarks */}
          <section className="pt-4 space-y-6 print-avoid-break">
            <h2 className="text-lg font-bold text-[#242424]">
              Authorized Election Officials — Certification & Signatures
            </h2>
            {report.review && (
              <div className="bg-[#FAF9F6] rounded-xl p-4 text-xs sm:text-sm space-y-1">
                <p className="font-bold text-[#242424]">
                  Committee Review: {RESULT_REVIEW_STATUS_LABELS[report.review.reviewStatus]}
                </p>
                <p className="text-[#5C5C58]">
                  {report.review.remarks || 'No additional remarks recorded.'}
                </p>
                <p className="text-[11px] text-[#5C5C58]">
                  Recorded by {report.review.reviewerName} · {formatDateTime(report.review.updatedAt)}
                </p>
              </div>
            )}
            <div className="grid sm:grid-cols-3 gap-6 pt-4">
              {['Election Chairperson', 'Returning / Results Officer', 'Faculty Staff Adviser'].map(
                (roleLabel) => (
                  <div key={roleLabel} className="space-y-2 pt-8">
                    <div className="h-0.5 bg-[#242424]/70 print-exact" />
                    <p className="text-xs font-bold text-[#242424]">{roleLabel}</p>
                    <p className="text-[11px] text-[#5C5C58]">Name · Signature · Date</p>
                  </div>
                )
              )}
            </div>
          </section>
        </div>
      )}

      {/* Administrative Result Review Form (screen only) */}
      {report && (
        <form
          onSubmit={(e) => void handleSaveReview(e)}
          className="editorial-card p-5 sm:p-6 space-y-4 no-print"
        >
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-[#E7742B]" />
            <h3 className="text-lg font-bold text-[#242424]">Administrative Result Review</h3>
          </div>
          <p className="text-xs sm:text-sm text-[#5C5C58]">
            Record the Election Committee&apos;s formal review decision and remarks after inspecting the CSV/PDF report. Saving a review never modifies recorded vote counts or automatically declares winners.
          </p>
          <div className="grid sm:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="review-status" className="text-xs font-semibold text-[#242424]">
                Review Status
              </label>
              <select
                id="review-status"
                value={reviewStatus}
                onChange={(e) => setReviewStatus(e.target.value as ResultReviewStatus)}
                className="w-full min-h-[44px] px-3 rounded-lg text-sm text-[#242424]"
              >
                {(Object.keys(RESULT_REVIEW_STATUS_LABELS) as ResultReviewStatus[]).map((key) => (
                  <option key={key} value={key}>
                    {RESULT_REVIEW_STATUS_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2 space-y-1.5">
              <label htmlFor="review-remarks" className="text-xs font-semibold text-[#242424]">
                Committee Remarks & Observations
              </label>
              <textarea
                id="review-remarks"
                rows={3}
                value={reviewRemarks}
                onChange={(e) => setReviewRemarks(e.target.value)}
                placeholder="Note any tie-breaking rules, majority threshold checks, or recount directives..."
                className="w-full p-3 rounded-lg text-sm text-[#242424]"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={busyAction !== null}
            className="px-5 min-h-[44px] text-sm font-semibold text-white bg-[#242424] hover:bg-[#3A3A36] rounded-lg cursor-pointer disabled:opacity-60"
          >
            {busyAction === 'review' ? 'Saving Review…' : 'Save Review Decision'}
          </button>
        </form>
      )}
    </div>
  );
}
