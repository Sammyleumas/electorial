import { ArrowRight, BarChart3, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { StatusText } from '../components/Brand.tsx';
import {
  AnimatedBar,
  HeroEntrance,
  RevealSection,
  StaggerGroup,
  StaggerItem,
} from '../components/MotionPrimitives.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { RegistrationCountdown } from '../components/RegistrationCountdown.tsx';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import {
  ELECTION_STATUS_LABELS,
  type AuthSessionUser,
  type Election,
  type PublicTurnoutReport,
} from '../shared/types.ts';

interface PublicTurnoutPageProps {
  elections: Election[];
  sessionUser?: AuthSessionUser | null;
  onNavigate: (next: AppRoute) => void;
}

export function PublicTurnoutPage({ elections, sessionUser, onNavigate }: PublicTurnoutPageProps) {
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
    <div>
      {/* Editorial Header */}
      <header className="bg-editorial-header border-b border-nuesa-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <HeroEntrance delay={0} y={14} className="space-y-2.5">
            <p className="text-xs font-mono font-semibold uppercase tracking-[0.12em] text-nuesa-orange inline-flex items-center gap-1.5">
              <BarChart3 className="w-3.5 h-3.5" />
              Live Participation Monitor
            </p>
            <h1 className="text-3xl sm:text-5xl font-bold tracking-[-0.03em] text-nuesa-charcoal">
              Department Voter Turnout
            </h1>
            <p className="text-sm sm:text-base text-nuesa-muted max-w-2xl leading-relaxed">
              Real-time aggregate participation across all six participating Engineering departments
              and academic levels. Individual candidate tallies stay sealed until official
              publication.
            </p>
          </HeroEntrance>

          <HeroEntrance delay={0.08} y={12} className="flex flex-wrap items-center gap-3">
            {elections.length > 1 && (
              <select
                aria-label="Select election"
                value={selectedElectionId}
                onChange={(e) => setSelectedElectionId(e.target.value)}
                className="px-3.5 min-h-[44px] text-xs font-medium bg-white border border-nuesa-border rounded-[var(--radius-control)]"
              >
                {elections.map((el) => (
                  <option key={el.id} value={el.id}>
                    {el.title} ({el.academicSession})
                  </option>
                ))}
              </select>
            )}
            <label className="inline-flex items-center gap-2 text-xs text-nuesa-muted cursor-pointer select-none min-h-[44px] px-1">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="w-4 h-4 accent-nuesa-orange"
              />
              Auto-refresh (30s)
            </label>
            <button
              type="button"
              disabled={loading || refreshing}
              onClick={() => void loadTurnout(true)}
              className="px-4 min-h-[44px] text-xs font-semibold text-nuesa-charcoal bg-white border border-nuesa-border hover:border-nuesa-charcoal rounded-[var(--radius-control)] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Updating…' : 'Refresh'}
            </button>
          </HeroEntrance>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-10">
        {error && (
          <div className="p-4 border border-[#B91C1C]/30 bg-[#FEF2F2] text-sm text-[#B91C1C] rounded-xl">
            {error}
          </div>
        )}

        {loading && !report ? (
          <div className="py-16 text-center text-sm text-nuesa-muted editorial-card bg-editorial-soft">
            Loading live turnout metrics…
          </div>
        ) : report ? (
          <>
            {/* Election Status + Timestamp + Voting Countdown */}
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-nuesa-muted">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="font-semibold text-nuesa-charcoal">{report.electionTitle}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{report.academicSession} Session</span>
                <span aria-hidden="true">·</span>
                <StatusText
                  tone={
                    report.electionStatus === 'voting_open' ||
                    report.electionStatus === 'published'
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
              ctaLabel={
                sessionUser
                  ? report.electionStatus === 'voting_open'
                    ? 'Vote Now'
                    : 'Open My Portal'
                  : report.electionStatus === 'voting_open'
                    ? 'Vote Now'
                    : 'Voter Login'
              }
              onActionClick={() =>
                onNavigate(
                  !sessionUser
                    ? { page: 'login-student' }
                    : sessionUser.kind === 'student'
                      ? { page: 'portal-student' }
                      : sessionUser.kind === 'candidate'
                        ? { page: 'portal-candidate' }
                        : { page: 'portal-admin' }
                )
              }
            />

            {/* 4-Column Bento KPI Strip */}
            <StaggerGroup className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
              <StaggerItem>
                <div className="editorial-card p-5 sm:p-6 space-y-1 h-full">
                  <p className="text-xs text-nuesa-muted">Eligible Register</p>
                  <p className="font-mono text-3xl font-bold text-nuesa-charcoal tabular-nums">
                    {report.totals.eligibleCount}
                  </p>
                  <p className="text-[11px] text-nuesa-muted">Verified faculty records</p>
                </div>
              </StaggerItem>
              <StaggerItem>
                <div className="editorial-card p-5 sm:p-6 space-y-1 h-full">
                  <p className="text-xs text-nuesa-muted">Approved Accounts</p>
                  <p className="font-mono text-3xl font-bold text-nuesa-charcoal tabular-nums">
                    {report.totals.approvedAccountsCount}
                  </p>
                  <p className="text-[11px] text-nuesa-muted">Cleared by committee</p>
                </div>
              </StaggerItem>
              <StaggerItem>
                <div className="editorial-card p-5 sm:p-6 space-y-1 h-full bg-gradient-to-br from-white to-nuesa-green-tint/50">
                  <p className="text-xs text-nuesa-muted">Ballots Cast</p>
                  <p className="font-mono text-3xl font-bold text-[#1E822C] tabular-nums">
                    {report.totals.votedCount}
                  </p>
                  <p className="text-[11px] text-nuesa-muted">Immutable receipts issued</p>
                </div>
              </StaggerItem>
              <StaggerItem>
                <div className="editorial-card p-5 sm:p-6 space-y-1 h-full bg-gradient-to-br from-white to-nuesa-orange-tint/60">
                  <p className="text-xs text-nuesa-muted">Overall Turnout</p>
                  <p className="font-mono text-3xl font-bold text-nuesa-orange tabular-nums">
                    {report.totals.turnoutPct.toFixed(1)}%
                  </p>
                  <div className="w-full h-2 bg-nuesa-border/80 rounded-full overflow-hidden mt-3">
                    <AnimatedBar percent={report.totals.turnoutPct} className="bg-nuesa-orange rounded-full" />
                  </div>
                </div>
              </StaggerItem>
            </StaggerGroup>

            {/* Sealed Tallies Notice */}
            <RevealSection>
              <div className="rounded-[var(--radius-panel)] border border-nuesa-border bg-editorial-soft p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
                <p className="text-nuesa-muted inline-flex items-start gap-2.5 leading-relaxed">
                  <Lock className="w-4 h-4 text-nuesa-charcoal shrink-0 mt-0.5" />
                  <span>{report.talliesNote}</span>
                </p>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onNavigate({ page: 'verify-receipt' })}
                    className="px-4 min-h-[40px] font-semibold text-nuesa-charcoal bg-white border border-nuesa-border hover:border-nuesa-charcoal rounded-[var(--radius-control)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Verify Receipt
                  </button>
                  {report.electionStatus === 'published' && (
                    <button
                      type="button"
                      onClick={() => onNavigate({ page: 'results' })}
                      className="group px-4 min-h-[40px] font-semibold text-white bg-nuesa-green hover:bg-[#1E822C] rounded-[var(--radius-control)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      View Official Results
                      <ArrowRight className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
                    </button>
                  )}
                </div>
              </div>
            </RevealSection>

            {/* Turnout by Engineering Department */}
            <RevealSection as="section" className="space-y-4">
              <div className="flex items-baseline justify-between gap-2 pb-2">
                <h2 className="text-xl sm:text-2xl font-bold tracking-[-0.02em] text-nuesa-charcoal">
                  Turnout by Engineering Department
                </h2>
                <span className="text-xs font-mono text-nuesa-muted tabular-nums">
                  {report.byDepartment.length} Departments
                </span>
              </div>

              <div className="editorial-card overflow-hidden divide-y divide-nuesa-border">
                {report.byDepartment.map((dept, idx) => {
                  const denom = Math.max(
                    dept.accreditedCount,
                    dept.approvedAccountsCount,
                    dept.eligibleCount
                  );
                  return (
                    <div key={dept.departmentId} className="p-5 sm:p-6 space-y-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div>
                          <span className="font-mono text-xs font-bold text-nuesa-orange mr-2.5">
                            {dept.departmentCode}
                          </span>
                          <span className="text-sm sm:text-base font-semibold text-nuesa-charcoal">
                            {dept.departmentName}
                          </span>
                        </div>
                        <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                          <span className="text-nuesa-muted">
                            <strong className="text-nuesa-charcoal">{dept.votedCount}</strong> /{' '}
                            {denom} voted
                          </span>
                          <span className="font-bold text-nuesa-charcoal min-w-[52px] text-right">
                            {dept.turnoutPct.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                      <div className="w-full h-2.5 bg-nuesa-surface rounded-full overflow-hidden">
                        <AnimatedBar
                          percent={dept.turnoutPct}
                          delay={idx * 0.04}
                          className={`rounded-full ${
                            dept.turnoutPct >= 50 ? 'bg-nuesa-green' : 'bg-nuesa-orange'
                          }`}
                        />
                      </div>
                      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-nuesa-muted font-mono tabular-nums">
                        <span>Eligible: {dept.eligibleCount}</span>
                        <span>Approved: {dept.approvedAccountsCount}</span>
                        <span>Accredited: {dept.accreditedCount}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </RevealSection>

            {/* Turnout by Academic Level */}
            <section className="space-y-4">
              <div className="flex items-baseline justify-between gap-2 pb-2">
                <h2 className="text-xl sm:text-2xl font-bold tracking-[-0.02em] text-nuesa-charcoal">
                  Turnout by Academic Level
                </h2>
                <span className="text-xs font-mono text-nuesa-muted">100L – 500L</span>
              </div>

              <StaggerGroup className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                {report.byLevel.map((row, idx) => (
                  <StaggerItem key={row.level}>
                    <div className="editorial-card editorial-card-interactive p-5 space-y-3 h-full">
                      <div className="flex items-baseline justify-between">
                        <span className="font-mono text-sm font-bold text-nuesa-charcoal">
                          {row.level}L
                        </span>
                        <span className="font-mono text-sm font-bold text-nuesa-orange tabular-nums">
                          {row.turnoutPct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="w-full h-2 bg-nuesa-surface rounded-full overflow-hidden">
                        <AnimatedBar
                          percent={row.turnoutPct}
                          delay={idx * 0.05}
                          className="bg-nuesa-charcoal rounded-full"
                        />
                      </div>
                      <p className="text-[11px] font-mono text-nuesa-muted tabular-nums">
                        {row.votedCount} voted · {row.eligibleCount} eligible
                      </p>
                    </div>
                  </StaggerItem>
                ))}
              </StaggerGroup>
            </section>
          </>
        ) : null}
      </div>
    </div>
  );
}
