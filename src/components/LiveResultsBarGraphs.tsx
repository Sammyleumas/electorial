import { BarChart3, CheckCircle2, FileText, Lock, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import {
  ELECTION_STATUS_LABELS,
  type LiveElectionResultsReport,
  type LivePositionResult,
} from '../shared/types.ts';

interface LiveResultsBarGraphsProps {
  electionId: string;
  /** Strictly admin-only. Students are never permitted to render or query live results. */
  mode?: 'admin';
  refreshKey?: number;
  pollMs?: number;
  compact?: boolean;
  onOpenReports?: () => void;
}

function formatPct(value: number): string {
  if (!Number.isFinite(value)) return '0%';
  return Number.isInteger(value) ? `${value}%` : `${value.toFixed(1)}%`;
}

function PositionBarCard({ pos, isLive }: { pos: LivePositionResult; isLive: boolean }) {
  const isUncontested = pos.ballotMode === 'uncontested' && pos.candidates.length === 1;
  const maxVotes = isUncontested
    ? Math.max(pos.candidates[0].yesCount, pos.candidates[0].noCount, 0)
    : Math.max(...pos.candidates.map((c) => c.voteCount), 0);

  return (
    <article className="editorial-card p-5 sm:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 bg-[#FAF9F6] -mx-5 sm:-mx-6 -mt-5 sm:-mt-6 px-5 sm:px-6 pt-5 sm:pt-6 rounded-t-2xl">
        <div>
          <h3 className="text-base sm:text-lg font-bold uppercase tracking-wide text-[#242424]">
            {pos.positionTitle}
          </h3>
          <p className="text-xs text-[#5C5C58] mt-0.5">
            {isUncontested ? 'Uncontested Position (YES / NO)' : 'Contested Position'} ·{' '}
            {pos.totalValidSelections} valid vote{pos.totalValidSelections === 1 ? '' : 's'}
            {pos.abstentionCount > 0
              ? ` · ${pos.abstentionCount} abstention${pos.abstentionCount === 1 ? '' : 's'}`
              : ''}
          </p>
        </div>
        <span className="text-xs font-semibold text-[#5C5C58] shrink-0">{pos.outcomeNote}</span>
      </div>

      {isUncontested ? (
        (() => {
          const cand = pos.candidates[0];
          const yesPct = Math.min(100, Math.max(0, cand.yesPercentage));
          const noPct = Math.min(100, Math.max(0, cand.noPercentage));
          return (
            <div className="space-y-4 pt-1">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm font-bold text-[#242424]">
                  {cand.displayName}
                  <span className="ml-2 font-mono text-xs font-medium text-[#5C5C58]">
                    {cand.departmentCode}
                  </span>
                </p>
              </div>

              <div className="space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                    <span className="font-bold text-[#1E822C]">YES</span>
                    <span className="font-mono font-semibold text-[#242424] tabular-nums">
                      {cand.yesCount} vote{cand.yesCount === 1 ? '' : 's'} ({formatPct(cand.yesPercentage)})
                    </span>
                  </div>
                  <div className="w-full h-5 bg-[#F2F2EE] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#25A937] rounded-full transition-all duration-500 ease-out"
                      style={{ width: `${yesPct}%` }}
                      role="progressbar"
                      aria-valuenow={cand.yesPercentage}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`YES votes for ${cand.displayName}`}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                    <span className="font-bold text-[#242424]">NO</span>
                    <span className="font-mono font-semibold text-[#242424] tabular-nums">
                      {cand.noCount} vote{cand.noCount === 1 ? '' : 's'} ({formatPct(cand.noPercentage)})
                    </span>
                  </div>
                  <div className="w-full h-5 bg-[#F2F2EE] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#242424] rounded-full transition-all duration-500 ease-out"
                      style={{ width: `${noPct}%` }}
                      role="progressbar"
                      aria-valuenow={cand.noPercentage}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`NO votes for ${cand.displayName}`}
                    />
                  </div>
                </div>
              </div>

              {maxVotes > 0 && cand.noCount >= cand.yesCount && (
                <p className="text-xs text-[#5C5C58] bg-[#FAF9F6] rounded-lg px-3 py-2">
                  Note: For an uncontested race, YES must exceed NO under standard rules before official declaration.
                </p>
              )}
            </div>
          );
        })()
      ) : (
        <div className="space-y-3.5 pt-1">
          {pos.candidates.map((cand) => {
            const pct = Math.min(100, Math.max(0, cand.percentage));
            const isLeading = maxVotes > 0 && cand.voteCount === maxVotes;
            return (
              <div key={cand.candidateId} className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs sm:text-sm">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-[#242424] truncate">{cand.displayName}</span>
                    <span className="font-mono text-[11px] text-[#5C5C58] shrink-0">
                      {cand.departmentCode}
                    </span>
                    {isLeading && pos.totalValidSelections > 0 && (
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wide shrink-0 ${
                          cand.outcome === 'tied' ? 'text-[#B45309]' : 'text-[#1E822C]'
                        }`}
                      >
                        {cand.outcome === 'tied'
                          ? 'Tied'
                          : isLive
                            ? 'Leading'
                            : 'Highest Votes'}
                      </span>
                    )}
                  </div>
                  <span className="font-mono font-semibold text-[#242424] tabular-nums shrink-0">
                    {cand.voteCount} vote{cand.voteCount === 1 ? '' : 's'} ({formatPct(cand.percentage)})
                  </span>
                </div>
                <div className="w-full h-5 bg-[#F2F2EE] rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ease-out ${
                      isLeading && pos.totalValidSelections > 0
                        ? 'bg-[#E7742B]'
                        : 'bg-[#E7742B]/65'
                    }`}
                    style={{ width: `${pct}%` }}
                    role="progressbar"
                    aria-valuenow={cand.percentage}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`Votes for ${cand.displayName}`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </article>
  );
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
          setError('Unable to load live voting results. Please tap Refresh Results.');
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

  return (
    <section className={compact ? 'space-y-4' : 'space-y-6'} aria-label="Admin Live Voting Results">
      <div className="editorial-card p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#E7742B] shrink-0" />
            <h2 className="text-lg sm:text-xl font-bold text-[#242424]">Live Voting Results</h2>
            <span className="text-[11px] font-bold uppercase tracking-wide text-[#5C5C58] bg-[#F4F4F1] px-2 py-0.5 rounded-md inline-flex items-center gap-1">
              <Lock className="w-3 h-3" /> Admin Only
            </span>
            {report && (
              <span
                className={`text-[11px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-md ${
                  isVotingOpen
                    ? 'text-[#1E822C] bg-[#EEF8F0]'
                    : 'text-[#242424] bg-[#F4F4F1]'
                }`}
              >
                {isVotingOpen
                  ? '● Live'
                  : report.electionStatus === 'voting_closed'
                    ? 'CLOSED — Final Totals'
                    : ELECTION_STATUS_LABELS[report.electionStatus]}
              </span>
            )}
          </div>
          <p className="text-xs text-[#5C5C58]">
            {report
              ? isVotingOpen
                ? `${report.electionTitle} · Updated ${formatDateTime(report.updatedAtIso)} · Auto-refreshes every ${Math.round(pollMs / 1000)}s`
                : `${report.electionTitle} · Last updated ${formatDateTime(report.updatedAtIso)} · Live updates stopped (voting closed)`
              : 'Loading authoritative ballot counts…'}
          </p>
          <p className="text-[11px] text-[#5C5C58]">
            Strictly hidden from students and public APIs. Aggregate totals only — zero individual ballot selections or voter identities.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isVotingOpen && onOpenReports && report && (
            <button
              type="button"
              onClick={onOpenReports}
              className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[42px] text-xs font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-lg cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              Election Reports
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadResults(true)}
            disabled={refreshing}
            className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[42px] text-xs font-semibold text-[#242424] bg-[#F4F4F1] hover:bg-[#EAEAE5] rounded-lg cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {report && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
          <div className="editorial-card p-4">
            <p className="text-xs text-[#5C5C58]">Registered Students</p>
            <p className="mt-1 font-mono text-2xl font-bold text-[#242424] tabular-nums">
              {report.totalRegistered ?? 0}
            </p>
          </div>
          <div className="editorial-card p-4">
            <p className="text-xs text-[#5C5C58]">Eligible Voters</p>
            <p className="mt-1 font-mono text-2xl font-bold text-[#242424] tabular-nums">
              {report.totalEligible ?? 0}
            </p>
          </div>
          <div className="editorial-card p-4">
            <p className="text-xs text-[#5C5C58]">Submitted Ballots</p>
            <p className="mt-1 font-mono text-2xl font-bold text-[#242424] tabular-nums">
              {report.totalSubmittedBallots ?? 0}
            </p>
          </div>
          <div className="editorial-card p-4">
            <p className="text-xs text-[#5C5C58]">Voter Turnout</p>
            <p className="mt-1 font-mono text-2xl font-bold text-[#1E822C] tabular-nums">
              {formatPct(report.turnoutPct ?? 0)}
            </p>
          </div>
          <div className="editorial-card p-4 col-span-2 lg:col-span-1">
            <p className="text-xs text-[#5C5C58]">Ballot Integrity</p>
            <p
              className={`mt-1.5 text-sm font-bold inline-flex items-center gap-1.5 ${
                report.reconciliationMatched ? 'text-[#1E822C]' : 'text-[#B91C1C]'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {report.reconciliationMatched ? 'Matched' : 'Check Audit'}
            </p>
            <p className="text-[11px] font-mono text-[#5C5C58] tabular-nums">
              {report.totalSubmittedBallots ?? 0} / {report.totalAnonymousBallots ?? 0}
            </p>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="p-4 text-sm text-[#B91C1C] bg-[#FEF2F2] rounded-xl"
        >
          {error}
        </div>
      )}

      {loading && !report ? (
        <div className="editorial-card p-8 text-center text-sm text-[#5C5C58]">
          Loading authoritative vote tallies…
        </div>
      ) : report && report.positions.length === 0 ? (
        <div className="editorial-card p-8 text-center text-sm text-[#5C5C58]">
          No active elective positions with approved candidates yet.
        </div>
      ) : report ? (
        <div className="space-y-4">
          {report.positions.map((pos) => (
            <PositionBarCard key={pos.positionId} pos={pos} isLive={isVotingOpen} />
          ))}
        </div>
      ) : null}
    </section>
  );
}
