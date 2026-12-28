import { CheckCircle2, FileText, Lock, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import {
  ELECTION_STATUS_LABELS,
  type LiveElectionResultsReport,
} from '../shared/types.ts';
import {
  ElectionResultBoard,
  type ResultBoardPosition,
} from './ElectionResultBoard.tsx';

interface LiveResultsBarGraphsProps {
  electionId: string;
  /** Strictly admin-only. Students are never permitted to render or query live results. */
  mode?: 'admin';
  refreshKey?: number;
  pollMs?: number;
  compact?: boolean;
  onOpenReports?: () => void;
}

export function LiveResultsBarGraphs({
  electionId,
  refreshKey = 0,
  pollMs = 5000,
  compact = false,
  onOpenReports,
}: LiveResultsBarGraphsProps) {
  const [report, setReport] = useState<LiveElectionResultsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const endpoint = `/api/admin/results/${encodeURIComponent(electionId)}/live`;
  const isVotingOpen = report?.electionStatus === 'voting_open';

  const loadResults = useCallback(
    async (isManual = false) => {
      if (isManual) setRefreshing(true);
      try {
        const res = await apiFetch<{
          report?: LiveElectionResultsReport;
          live?: LiveElectionResultsReport;
        }>(endpoint);
        const nextReport = res.report ?? res.live ?? null;
        if (!nextReport) {
          setError('Unable to load live voting results. Please tap Refresh.');
          return;
        }
        setReport(nextReport);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load live voting results.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [endpoint]
  );

  useEffect(() => {
    setLoading(true);
    void loadResults(false);
  }, [loadResults, refreshKey]);

  // Stop automatic polling immediately once voting closes
  useEffect(() => {
    if (pollMs <= 0 || !isVotingOpen) return undefined;
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        void loadResults(false);
      }
    }, pollMs);
    return () => window.clearInterval(timer);
  }, [loadResults, pollMs, isVotingOpen]);

  const boardPositions = useMemo<ResultBoardPosition[]>(() => {
    if (!report) return [];
    return report.positions.map((pos) => {
      const isUncontested = pos.ballotMode === 'uncontested' && pos.candidates.length === 1;
      const maxVotes = isUncontested
        ? Math.max(pos.candidates[0].yesCount, pos.candidates[0].noCount, 0)
        : Math.max(...pos.candidates.map((c) => c.voteCount), 0);

      return {
        positionId: pos.positionId,
        positionTitle: pos.positionTitle,
        displayOrder: pos.displayOrder,
        ballotMode: pos.ballotMode,
        totalVotesCast: pos.totalValidSelections,
        abstentionCount: pos.abstentionCount,
        subtitleNote: pos.outcomeNote,
        candidates: [...pos.candidates]
          .sort((a, b) => b.voteCount - a.voteCount)
          .map((c) => {
            const isTop = maxVotes > 0 && (isUncontested ? c.yesCount > c.noCount : c.voteCount === maxVotes);
            return {
              candidateId: c.candidateId,
              displayName: c.displayName,
              departmentCode: c.departmentCode,
              photoUrl: c.photoUrl,
              voteCount: c.voteCount,
              percentage: c.percentage,
              yesCount: c.yesCount,
              yesPercentage: c.yesPercentage,
              noCount: c.noCount,
              noPercentage: c.noPercentage,
              statusLabel:
                c.outcome === 'tied'
                  ? 'Tied'
                  : isTop && pos.totalValidSelections > 0
                    ? isVotingOpen
                      ? 'Leading'
                      : 'Highest Votes'
                    : null,
              statusTone:
                c.outcome === 'tied'
                  ? 'warning'
                  : isTop && pos.totalValidSelections > 0
                    ? 'success'
                    : 'neutral',
            };
          }),
      };
    });
  }, [report, isVotingOpen]);

  return (
    <section className={compact ? 'space-y-4' : 'space-y-6'} aria-label="Admin Live Voting Results">
      {error && (
        <div role="alert" className="p-4 text-base text-[#B91C1C] bg-[#FEF2F2] rounded-2xl">
          {error}
        </div>
      )}

      {loading && !report ? (
        <div className="bg-white rounded-2xl p-10 text-center text-base text-[#5C5C58] shadow-sm">
          Loading authoritative vote tallies…
        </div>
      ) : report ? (
        <>
          <div className="bg-white rounded-2xl px-5 py-3.5 shadow-sm flex flex-wrap items-center justify-between gap-3 text-sm text-[#4A4A46]">
            <span className="inline-flex items-center gap-2 font-semibold text-[#1A1A18]">
              <Lock className="w-4 h-4 text-[#E7742B] shrink-0" />
              Admin-Only Live Results — strictly hidden from students and public APIs
            </span>
            <span
              className={`inline-flex items-center gap-1.5 font-semibold ${
                report.reconciliationMatched ? 'text-[#1E822C]' : 'text-[#B91C1C]'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {report.reconciliationMatched ? 'Integrity Matched' : 'Check Audit'} (
              {report.totalSubmittedBallots} / {report.totalAnonymousBallots})
            </span>
          </div>

          <ElectionResultBoard
            electionTitle={report.electionTitle}
            statusLabel={
              isVotingOpen
                ? 'Live'
                : report.electionStatus === 'voting_closed'
                  ? 'CLOSED — Final Totals'
                  : ELECTION_STATUS_LABELS[report.electionStatus]
            }
            isLive={isVotingOpen}
            totalBallotsCast={report.totalSubmittedBallots ?? 0}
            turnoutPercentage={report.turnoutPct ?? 0}
            accreditedRoll={report.totalEligible ?? 0}
            totalRegistered={report.totalRegistered ?? 0}
            positions={boardPositions}
            subHeaderNote={
              isVotingOpen
                ? `Updated ${formatDateTime(report.updatedAtIso)} · Auto-refreshes every ${Math.round(pollMs / 1000)}s`
                : `Last updated ${formatDateTime(report.updatedAtIso)} · Live updates stopped (voting closed)`
            }
            headerRight={
              <>
                {!isVotingOpen && onOpenReports && (
                  <button
                    type="button"
                    onClick={onOpenReports}
                    className="inline-flex items-center justify-center gap-2 px-5 min-h-[46px] text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-xl cursor-pointer whitespace-nowrap"
                  >
                    <FileText className="w-4 h-4" />
                    Election Reports
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void loadResults(true)}
                  disabled={refreshing}
                  className="inline-flex items-center justify-center gap-2 px-5 min-h-[46px] text-sm font-semibold text-[#1A1A18] bg-[#F4F4F1] hover:bg-[#EAEAE5] rounded-xl cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                  {refreshing ? 'Refreshing…' : 'Refresh'}
                </button>
              </>
            }
          />
        </>
      ) : null}
    </section>
  );
}
