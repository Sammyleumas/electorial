import { BarChart3, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { StatusText } from '../components/Brand.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { RegistrationCountdown } from '../components/RegistrationCountdown.tsx';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import {
  ELECTION_STATUS_LABELS,
  type Election,
  type PublicTurnoutReport,
} from '../shared/types.ts';

interface PublicTurnoutPageProps {
  elections: Election[];
  onNavigate: (next: AppRoute) => void;
}

export function PublicTurnoutPage({ elections, onNavigate }: PublicTurnoutPageProps) {
  const [selectedElectionId, setSelectedElectionId] = useState<string>(elections[0]?.id ?? '');
  const [report, setReport] = useState<PublicTurnoutReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTurnout = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const qs = selectedElectionId
          ? `?electionId=${encodeURIComponent(selectedElectionId)}`
          : '';
        const data = await apiFetch<PublicTurnoutReport>(`/api/public/turnout${qs}`);
        setReport(data);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load live turnout data.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [selectedElectionId]
  );

  useEffect(() => {
    void loadTurnout(false);
  }, [loadTurnout]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void loadTurnout(true);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, loadTurnout]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-10">
      {/* Header */}
      <div className="border-b border-[#E5E5E2] pb-6 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#E7742B] inline-flex items-center gap-1.5">
            <BarChart3 className="w-3.5 h-3.5" />
            Live Participation Monitor
          </p>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#242424]">
            Department Voter Turnout
          </h1>
          <p className="text-sm sm:text-base text-[#5C5C58] max-w-2xl leading-relaxed">
            Real-time aggregate participation across all six participating Engineering departments and academic levels. Individual candidate tallies stay sealed until official publication.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {elections.length > 1 && (
            <select
              aria-label="Select election"
              value={selectedElectionId}
              onChange={(e) => setSelectedElectionId(e.target.value)}
              className="px-3 py-2 text-xs font-medium bg-white border border-[#E5E5E2] rounded-md"
            >
              {elections.map((el) => (
                <option key={el.id} value={el.id}>
                  {el.title} ({el.academicSession})
                </option>
              ))}
            </select>
          )}
          <label className="inline-flex items-center gap-1.5 text-xs text-[#5C5C58] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="w-3.5 h-3.5 accent-[#E7742B]"
            />
            Auto-refresh (30s)
          </label>
          <button
            type="button"
            disabled={loading || refreshing}
            onClick={() => void loadTurnout(true)}
            className="px-3.5 py-2 text-xs font-semibold text-[#242424] bg-white border border-[#E5E5E2] hover:border-[#242424] rounded-md inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Updating…' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 border border-[#B91C1C]/30 bg-[#FEF2F2] text-sm text-[#B91C1C] rounded-md">
          {error}
        </div>
      )}

      {loading && !report ? (
        <div className="py-16 text-center text-sm text-[#5C5C58] border border-[#E5E5E2] rounded-lg bg-[#F7F7F5]">
          Loading live turnout metrics…
        </div>
      ) : report ? (
        <>
          {/* Election Status + Timestamp + Voting Countdown */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#5C5C58]">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-semibold text-[#242424]">{report.electionTitle}</span>
              <span aria-hidden="true">·</span>
              <span>{report.academicSession} Session</span>
              <span aria-hidden="true">·</span>
              <StatusText
                tone={
                  report.electionStatus === 'voting_open' || report.electionStatus === 'published'
                    ? 'success'
                    : 'accent'
                }
                label={ELECTION_STATUS_LABELS[report.electionStatus]}
              />
            </div>
            <span className="font-mono tabular-nums">
              Server clock: {formatDateTime(report.serverTimeIso)}
            </span>
          </div>

          <RegistrationCountdown
            kind="voting"
            opensAtIso={report.votingOpensAt}
            closesAtIso={report.votingClosesAt}
            serverTimeIso={report.serverTimeIso}
            label="Electronic Voting Window"
            variant="banner"
            ctaLabel={report.electionStatus === 'voting_open' ? 'Vote Now' : 'Voter Portal'}
            onActionClick={() => onNavigate({ page: 'login-student' })}
          />

          {/* 4-Column Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="border border-[#E5E5E2] rounded-lg p-5 bg-white space-y-1">
              <p className="text-xs text-[#5C5C58]">Eligible Register</p>
              <p className="font-mono text-2xl sm:text-3xl font-bold text-[#242424] tabular-nums">
                {report.totals.eligibleCount}
              </p>
              <p className="text-[11px] text-[#5C5C58]">Verified faculty records</p>
            </div>
            <div className="border border-[#E5E5E2] rounded-lg p-5 bg-white space-y-1">
              <p className="text-xs text-[#5C5C58]">Approved Accounts</p>
              <p className="font-mono text-2xl sm:text-3xl font-bold text-[#242424] tabular-nums">
                {report.totals.approvedAccountsCount}
              </p>
              <p className="text-[11px] text-[#5C5C58]">Cleared by committee</p>
            </div>
            <div className="border border-[#E5E5E2] rounded-lg p-5 bg-white space-y-1">
              <p className="text-xs text-[#5C5C58]">Ballots Cast</p>
              <p className="font-mono text-2xl sm:text-3xl font-bold text-[#1E822C] tabular-nums">
                {report.totals.votedCount}
              </p>
              <p className="text-[11px] text-[#5C5C58]">Immutable receipts issued</p>
            </div>
            <div className="border border-[#E5E5E2] rounded-lg p-5 bg-[#F7F7F5] space-y-1">
              <p className="text-xs text-[#5C5C58]">Overall Turnout</p>
              <p className="font-mono text-2xl sm:text-3xl font-bold text-[#E7742B] tabular-nums">
                {report.totals.turnoutPct.toFixed(1)}%
              </p>
              <div className="w-full h-1.5 bg-[#E5E5E2] rounded-xs overflow-hidden mt-2">
                <div
                  className="h-full bg-[#E7742B] transition-all duration-300"
                  style={{ width: `${Math.min(100, report.totals.turnoutPct)}%` }}
                />
              </div>
            </div>
          </div>

          {/* Sealed Tallies Notice */}
          <div className="border border-[#E5E5E2] bg-[#F7F7F5] rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <p className="text-[#5C5C58] inline-flex items-start gap-2 leading-relaxed">
              <Lock className="w-4 h-4 text-[#242424] shrink-0 mt-0.5" />
              <span>{report.talliesNote}</span>
            </p>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onNavigate({ page: 'verify-receipt' })}
                className="px-3 py-1.5 font-semibold text-[#242424] bg-white border border-[#E5E5E2] hover:border-[#242424] rounded-md inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Verify Receipt
              </button>
              {report.electionStatus === 'published' && (
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'results' })}
                  className="px-3 py-1.5 font-semibold text-white bg-[#25A937] hover:bg-[#1E822C] rounded-md cursor-pointer"
                >
                  View Official Results →
                </button>
              )}
            </div>
          </div>

          {/* Turnout by Engineering Department */}
          <section className="space-y-4">
            <div className="flex items-baseline justify-between gap-2 border-b border-[#E5E5E2] pb-3">
              <h2 className="text-lg sm:text-xl font-bold text-[#242424]">
                Turnout by Engineering Department
              </h2>
              <span className="text-xs font-mono text-[#5C5C58] tabular-nums">
                {report.byDepartment.length} Departments
              </span>
            </div>

            <div className="border border-[#E5E5E2] rounded-lg overflow-hidden bg-white divide-y divide-[#E5E5E2]">
              {report.byDepartment.map((dept) => {
                const denom = Math.max(
                  dept.accreditedCount,
                  dept.approvedAccountsCount,
                  dept.eligibleCount
                );
                return (
                  <div key={dept.departmentId} className="p-4 sm:p-5 space-y-2.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs font-bold text-[#E7742B] mr-2">
                          {dept.departmentCode}
                        </span>
                        <span className="text-sm font-semibold text-[#242424]">
                          {dept.departmentName}
                        </span>
                      </div>
                      <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                        <span className="text-[#5C5C58]">
                          <strong className="text-[#242424]">{dept.votedCount}</strong> / {denom} voted
                        </span>
                        <span className="font-bold text-[#242424] min-w-[48px] text-right">
                          {dept.turnoutPct.toFixed(1)}%
                        </span>
                      </div>
                    </div>
                    <div className="w-full h-2.5 bg-[#F7F7F5] border border-[#E5E5E2] rounded-xs overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          dept.turnoutPct >= 50 ? 'bg-[#25A937]' : 'bg-[#E7742B]'
                        }`}
                        style={{ width: `${Math.min(100, dept.turnoutPct)}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-[#5C5C58] font-mono tabular-nums">
                      <span>Eligible: {dept.eligibleCount}</span>
                      <span>Approved: {dept.approvedAccountsCount}</span>
                      <span>Accredited: {dept.accreditedCount}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Turnout by Academic Level */}
          <section className="space-y-4">
            <div className="flex items-baseline justify-between gap-2 border-b border-[#E5E5E2] pb-3">
              <h2 className="text-lg sm:text-xl font-bold text-[#242424]">
                Turnout by Academic Level
              </h2>
              <span className="text-xs font-mono text-[#5C5C58]">100L – 500L</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              {report.byLevel.map((row) => (
                <div
                  key={row.level}
                  className="border border-[#E5E5E2] rounded-lg p-4 bg-white space-y-2.5"
                >
                  <div className="flex items-baseline justify-between">
                    <span className="font-mono text-sm font-bold text-[#242424]">
                      {row.level}L
                    </span>
                    <span className="font-mono text-sm font-bold text-[#E7742B] tabular-nums">
                      {row.turnoutPct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="w-full h-2 bg-[#F7F7F5] border border-[#E5E5E2] rounded-xs overflow-hidden">
                    <div
                      className="h-full bg-[#242424] transition-all duration-300"
                      style={{ width: `${Math.min(100, row.turnoutPct)}%` }}
                    />
                  </div>
                  <p className="text-[11px] font-mono text-[#5C5C58] tabular-nums">
                    {row.votedCount} voted · {row.eligibleCount} eligible
                  </p>
                </div>
              ))}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
