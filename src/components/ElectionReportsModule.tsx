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
import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, formatDateTime, getSessionToken } from '../lib/api.ts';
import {
  RESULT_REVIEW_STATUS_LABELS,
  type ElectionReportPayload,
  type ResultReviewStatus,
} from '../shared/types.ts';
import {
  ElectionResultBoard,
  type ResultBoardPosition,
} from './ElectionResultBoard.tsx';

interface ElectionReportsModuleProps {
  electionId: string;
  canExport: boolean;
  canVerify: boolean;
  canPublish: boolean;
  onRefreshParent: () => Promise<void>;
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

  const boardPositions = useMemo<ResultBoardPosition[]>(() => {
    if (!report) return [];
    return report.positions.map((pos) => ({
      positionId: pos.positionId,
      positionTitle: pos.positionTitle,
      displayOrder: pos.displayOrder,
      ballotMode: pos.ballotMode,
      totalVotesCast: pos.totalValidVotes,
      abstentionCount: pos.abstentionCount,
      subtitleNote:
        pos.ballotMode === 'uncontested'
          ? `Uncontested Position (YES / NO) · ${pos.totalValidVotes} decisive votes`
          : `Contested Position · ${pos.totalValidVotes} valid votes`,
      flagNote: pos.flagNote,
      candidates: pos.entries.map((entry) => ({
        candidateId: entry.candidateId,
        displayName: entry.displayName,
        departmentCode: entry.departmentCode,
        photoUrl: entry.photoUrl,
        voteCount: entry.voteCount,
        percentage: entry.percentage,
        yesCount: entry.yesCount,
        yesPercentage: entry.yesPercentage,
        noCount: entry.noCount,
        noPercentage: entry.noPercentage,
        statusLabel: entry.highestVoteLabel,
        statusTone:
          entry.isTied
            ? 'warning'
            : entry.declarationStatus === 'officially_declared'
              ? 'success'
              : entry.isHighestVote
                ? 'accent'
                : 'neutral',
        marginNote:
          pos.ballotMode === 'contested' && entry.marginFromNext !== null
            ? `Margin: +${entry.marginFromNext}`
            : null,
      })),
    }));
  }, [report]);

  return (
    <div className="space-y-6">
      {/* Control Toolbar (hidden in PDF print) */}
      <div className="bg-white rounded-2xl p-6 shadow-sm space-y-4 no-print">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <FileText className="w-6 h-6 text-[#E7742B]" />
              <h2 className="text-2xl font-extrabold text-[#1A1A18]">
                Election Reports &amp; Result Review
              </h2>
              {report && (
                <span
                  className={`text-xs font-bold uppercase tracking-wide px-3 py-1 rounded-full ${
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
            <p className="text-base text-[#5C5C58] leading-relaxed">
              Download Excel/Sheets CSV reports or print the official PDF report formatted with candidate cards, vote counts, percentages, and signatures. Zero voter identities are ever exposed.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadReport()}
              disabled={loading}
              className="px-4 min-h-[46px] text-sm font-semibold text-[#1A1A18] bg-[#F4F4F1] hover:bg-[#EAEAE5] rounded-xl inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {canExport && (
              <>
                <button
                  type="button"
                  onClick={() => void handleDownloadCsv()}
                  disabled={busyAction !== null || !report}
                  className="px-5 min-h-[46px] text-sm font-semibold text-[#1E822C] bg-[#EEF8F0] hover:bg-[#DCF1E1] rounded-xl inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-4 h-4" />
                  {busyAction === 'csv' ? 'Exporting…' : 'Download CSV'}
                </button>
                <button
                  type="button"
                  onClick={() => void handlePrintPdf()}
                  disabled={busyAction !== null || !report}
                  className="px-5 min-h-[46px] text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-xl inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Printer className="w-4 h-4" />
                  {busyAction === 'pdf' ? 'Preparing…' : 'Print / Save PDF'}
                </button>
              </>
            )}
          </div>
        </div>

        {!isClosedOrLater && report && (
          <div className="p-4 bg-[#FDF2EA] rounded-xl text-sm sm:text-base text-[#9A3412] flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
            <span>
              Voting is currently open. Final report verification and official publication become available after an administrator closes the voting window.
            </span>
          </div>
        )}

        {error && (
          <div role="alert" className="p-4 text-base text-[#B91C1C] bg-[#FEF2F2] rounded-xl">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="p-4 text-base text-[#1E822C] bg-[#EEF8F0] rounded-xl">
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
                className="px-5 min-h-[46px] text-sm font-semibold text-white bg-[#242424] hover:bg-[#3A3A36] rounded-xl inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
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
                className="px-5 min-h-[46px] text-sm font-semibold text-white bg-[#25A937] hover:bg-[#1E8C2D] rounded-xl inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                {busyAction === 'publish' ? 'Publishing…' : 'Approve & Publish Official Results'}
              </button>
            )}
            {report.verifiedAt && (
              <span className="text-sm text-[#5C5C58]">
                Verified by <strong>{report.verifiedByName}</strong> on {formatDateTime(report.verifiedAt)}
              </span>
            )}
            {report.published && report.publishedAt && (
              <span className="text-sm text-[#1E822C] font-semibold">
                Published by {report.approvedByName} on {formatDateTime(report.publishedAt)}
              </span>
            )}
          </div>
        )}
      </div>

      {loading && !report && (
        <div className="bg-white rounded-2xl p-10 text-center text-base text-[#5C5C58] shadow-sm">
          Generating authoritative election report…
        </div>
      )}

      {/* Printable Institutional Election Report matching attached screenshot format */}
      {report && (
        <div className="space-y-6 print-exact">
          <ElectionResultBoard
            electionTitle={report.electionName}
            academicSession={report.academicSession}
            statusLabel={report.electionStatusLabel}
            totalBallotsCast={report.totalSubmittedBallots}
            turnoutPercentage={report.turnoutPercentage}
            accreditedRoll={report.totalEligibleVoters}
            totalRegistered={report.totalRegisteredStudents}
            positions={boardPositions}
            subHeaderNote={`Report Date: ${formatDateTime(report.generatedAtIso)} · Reconciliation: ${
              report.reconciliationMatched
                ? `Matched (${report.totalSubmittedBallots} participations = ${report.totalAnonymousBallots} anonymous ballots)`
                : `Mismatch (${report.totalSubmittedBallots} vs ${report.totalAnonymousBallots})`
            } · Integrity: ${report.reconciliationHash.slice(0, 16)}…`}
          />

          {/* Executive Note & Highest Recorded Votes Summary */}
          <section className="bg-white rounded-2xl p-6 sm:p-8 shadow-sm space-y-5 print-avoid-break">
            <div className="space-y-2">
              <h3 className="text-xl sm:text-2xl font-extrabold text-[#1A1A18]">
                Highest Recorded Votes Summary
              </h3>
              <p className="text-sm sm:text-base text-[#5C5C58] leading-relaxed">
                {report.published
                  ? 'Official results have been verified and approved for public declaration.'
                  : 'Entries listed as highest recorded votes are NOT officially declared winners until authorized election committee review, majority threshold checks, and tie-breaking procedures are completed.'}
              </p>
            </div>

            <div className="overflow-x-auto bg-[#FAF9F6] rounded-2xl">
              <table className="w-full text-left text-sm sm:text-base">
                <thead className="bg-[#F2F2EE] text-[#4A4A46] text-xs sm:text-sm uppercase tracking-wider">
                  <tr>
                    <th className="py-3.5 px-4 font-bold">Position</th>
                    <th className="py-3.5 px-4 font-bold">Highest Recorded Result</th>
                    <th className="py-3.5 px-4 font-bold">Declaration Status</th>
                  </tr>
                </thead>
                <tbody>
                  {report.positions.map((pos, idx) => (
                    <tr key={pos.positionId} className={idx % 2 === 1 ? 'bg-white/75' : ''}>
                      <td className="py-3.5 px-4 font-bold text-[#1A1A18]">{pos.positionTitle}</td>
                      <td className="py-3.5 px-4 text-[#1A1A18]">{pos.highestVoteSummary}</td>
                      <td className="py-3.5 px-4 text-sm font-semibold text-[#5C5C58]">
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

          {/* Authorized Election Officials' Signatures & Remarks */}
          <section className="bg-white rounded-2xl p-6 sm:p-8 shadow-sm space-y-6 print-avoid-break">
            <h3 className="text-xl sm:text-2xl font-extrabold text-[#1A1A18]">
              Authorized Election Officials — Certification &amp; Signatures
            </h3>
            {report.review && (
              <div className="bg-[#FAF9F6] rounded-xl p-5 text-sm sm:text-base space-y-1.5">
                <p className="font-bold text-[#1A1A18]">
                  Committee Review: {RESULT_REVIEW_STATUS_LABELS[report.review.reviewStatus]}
                </p>
                <p className="text-[#4A4A46]">
                  {report.review.remarks || 'No additional remarks recorded.'}
                </p>
                <p className="text-xs sm:text-sm text-[#5C5C58]">
                  Recorded by {report.review.reviewerName} · {formatDateTime(report.review.updatedAt)}
                </p>
              </div>
            )}
            <div className="grid sm:grid-cols-3 gap-8 pt-6">
              {['Election Chairperson', 'Returning / Results Officer', 'Faculty Staff Adviser'].map(
                (roleLabel) => (
                  <div key={roleLabel} className="space-y-2 pt-8">
                    <div className="h-0.5 bg-[#242424]/75 print-exact" />
                    <p className="text-base font-bold text-[#1A1A18]">{roleLabel}</p>
                    <p className="text-sm text-[#5C5C58]">Name · Signature · Date</p>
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
          className="bg-white rounded-2xl p-6 sm:p-7 shadow-sm space-y-4 no-print"
        >
          <div className="flex items-center gap-2.5">
            <ClipboardCheck className="w-6 h-6 text-[#E7742B]" />
            <h3 className="text-xl font-extrabold text-[#1A1A18]">Administrative Result Review</h3>
          </div>
          <p className="text-sm sm:text-base text-[#5C5C58]">
            Record the Election Committee&apos;s formal review decision and remarks after inspecting the report. Saving a review never modifies recorded vote counts or automatically declares winners.
          </p>
          <div className="grid sm:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="review-status" className="text-sm font-semibold text-[#1A1A18]">
                Review Status
              </label>
              <select
                id="review-status"
                value={reviewStatus}
                onChange={(e) => setReviewStatus(e.target.value as ResultReviewStatus)}
                className="w-full min-h-[48px] px-3.5 rounded-xl bg-[#F5F5F2] text-base text-[#1A1A18]"
              >
                {(Object.keys(RESULT_REVIEW_STATUS_LABELS) as ResultReviewStatus[]).map((key) => (
                  <option key={key} value={key}>
                    {RESULT_REVIEW_STATUS_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2 space-y-1.5">
              <label htmlFor="review-remarks" className="text-sm font-semibold text-[#1A1A18]">
                Committee Remarks &amp; Observations
              </label>
              <textarea
                id="review-remarks"
                rows={3}
                value={reviewRemarks}
                onChange={(e) => setReviewRemarks(e.target.value)}
                placeholder="Note any tie-breaking rules, majority threshold checks, or recount directives..."
                className="w-full p-3.5 rounded-xl bg-[#F5F5F2] text-base text-[#1A1A18]"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={busyAction !== null}
            className="px-6 min-h-[48px] text-base font-semibold text-white bg-[#242424] hover:bg-[#3A3A36] rounded-xl cursor-pointer disabled:opacity-60"
          >
            {busyAction === 'review' ? 'Saving Review…' : 'Save Review Decision'}
          </button>
        </form>
      )}
    </div>
  );
}
