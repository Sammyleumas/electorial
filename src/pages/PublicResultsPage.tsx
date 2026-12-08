import { CheckCircle2, FileText, Lock, Printer } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { StatusText } from '../components/Brand.tsx';
import {
  AnimatedBar,
  HeroEntrance,
  RevealSection,
  SPRING_SNAPPY,
  StaggerGroup,
  StaggerItem,
} from '../components/MotionPrimitives.tsx';
import { OfficialResultCertificate } from '../components/OfficialResultCertificate.tsx';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import type { Election, ResultPublicationReport } from '../shared/types.ts';

export function PublicResultsPage({ elections }: { elections: Election[] }) {
  const [selectedElectionId, setSelectedElectionId] = useState<string>(
    elections.find((e) => e.status === 'published')?.id ?? elections[0]?.id ?? ''
  );
  const [report, setReport] = useState<ResultPublicationReport | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'summary' | 'certificate'>('summary');

  useEffect(() => {
    if (!selectedElectionId) return;
    let active = true;
    setLoading(true);
    apiFetch<{
      report: ResultPublicationReport | null;
      isLocked: boolean;
      message: string;
    }>(`/api/public/results?electionId=${encodeURIComponent(selectedElectionId)}`)
      .then((res) => {
        if (!active) return;
        setReport(res.report);
        setIsLocked(res.isLocked);
        setMessage(res.message);
      })
      .catch((err: Error) => {
        if (!active) return;
        setReport(null);
        setIsLocked(true);
        setMessage(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedElectionId]);

  return (
    <div>
      <header className="bg-editorial-header border-b border-nuesa-border no-print">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <HeroEntrance delay={0} y={14}>
            <p className="text-xs font-mono font-semibold uppercase tracking-[0.12em] text-nuesa-orange">
              Official Verification & Publication Archive
            </p>
            <h1 className="mt-1.5 text-3xl sm:text-5xl font-bold tracking-[-0.03em] text-nuesa-charcoal">
              Published Election Results
            </h1>
          </HeroEntrance>

          <HeroEntrance delay={0.08} y={12} className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Select election"
              value={selectedElectionId}
              onChange={(e) => setSelectedElectionId(e.target.value)}
              className="px-3.5 min-h-[44px] text-sm border border-nuesa-border rounded-[var(--radius-control)] bg-white focus:border-nuesa-orange"
            >
              {elections.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.academicSession} — {e.title}{' '}
                  {e.status === 'published' ? '(Published)' : '(Sealed)'}
                </option>
              ))}
            </select>

            {report && (
              <>
                {/* Animated segmented view toggle */}
                <div className="inline-flex p-1 bg-nuesa-surface border border-nuesa-border rounded-xl">
                  {(
                    [
                      ['summary', 'Standard View'],
                      ['certificate', 'Declaration Sheet'],
                    ] as const
                  ).map(([modeKey, label]) => {
                    const active = viewMode === modeKey;
                    return (
                      <button
                        key={modeKey}
                        type="button"
                        onClick={() => setViewMode(modeKey)}
                        className={`relative px-3.5 min-h-[36px] text-xs font-medium rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'text-nuesa-charcoal font-semibold'
                            : 'text-nuesa-muted hover:text-nuesa-charcoal'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="results-view-mode"
                            transition={SPRING_SNAPPY}
                            className="absolute inset-0 bg-white rounded-lg shadow-xs border border-nuesa-border/60"
                          />
                        )}
                        <span className="relative z-10 inline-flex items-center gap-1.5">
                          {modeKey === 'certificate' && <FileText className="w-3.5 h-3.5" />}
                          {label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (viewMode !== 'certificate') {
                      setViewMode('certificate');
                      window.setTimeout(() => window.print(), 80);
                    } else {
                      window.print();
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 min-h-[44px] text-xs sm:text-sm font-semibold bg-white border border-nuesa-border rounded-[var(--radius-control)] hover:border-nuesa-charcoal transition-colors cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  Print Official PDF
                </button>
              </>
            )}
          </HeroEntrance>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
        {loading ? (
          <p className="text-sm text-nuesa-muted">Checking publication record…</p>
        ) : isLocked || !report ? (
          <RevealSection>
            <div className="p-10 sm:p-14 border border-nuesa-border rounded-[var(--radius-panel)] bg-editorial-soft text-center space-y-3">
              <div className="h-12 w-12 rounded-2xl bg-white border border-nuesa-border flex items-center justify-center mx-auto shadow-xs">
                <Lock className="w-5 h-5 text-nuesa-muted" />
              </div>
              <h2 className="text-lg sm:text-xl font-bold text-nuesa-charcoal">
                Results Not Yet Published
              </h2>
              <p className="text-sm text-nuesa-muted max-w-lg mx-auto leading-relaxed">{message}</p>
            </div>
          </RevealSection>
        ) : viewMode === 'certificate' ? (
          <OfficialResultCertificate report={report} />
        ) : (
          <div className="space-y-10">
            {/* Reconciliation & Authorization Header */}
            <RevealSection>
              <div className="editorial-card rounded-[var(--radius-panel)] p-6 sm:p-8 bg-gradient-to-br from-white via-white to-nuesa-green-tint/45 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#1E822C]">
                    <CheckCircle2 className="w-4 h-4" />
                    Officially Verified & Published
                  </div>
                  <span className="font-mono text-xs text-nuesa-muted tabular-nums">
                    Published {formatDateTime(report.publishedAt)}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 pt-4 border-t border-nuesa-border">
                  <div>
                    <p className="text-xs text-nuesa-muted">Eligible Voters</p>
                    <p className="mt-1 font-mono text-2xl font-bold text-nuesa-charcoal tabular-nums">
                      {report.totalEligible}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-nuesa-muted">Accredited Voters</p>
                    <p className="mt-1 font-mono text-2xl font-bold text-nuesa-charcoal tabular-nums">
                      {report.totalAccredited}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-nuesa-muted">Accepted Ballots</p>
                    <p className="mt-1 font-mono text-2xl font-bold text-nuesa-charcoal tabular-nums">
                      {report.totalAnonymousBallots}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-nuesa-muted">Accredited Turnout</p>
                    <p className="mt-1 font-mono text-2xl font-bold text-nuesa-orange tabular-nums">
                      {report.turnoutPercentage.toFixed(1)}%
                    </p>
                  </div>
                </div>

                <div className="text-xs text-nuesa-muted space-y-1.5 pt-4 border-t border-nuesa-border">
                  <p>{report.reconciliationNotes}</p>
                  <p>
                    Verified by{' '}
                    <strong className="text-nuesa-charcoal">{report.verifiedByName}</strong> ·
                    Authorized for publication by{' '}
                    <strong className="text-nuesa-charcoal">{report.approvedByName}</strong>
                  </p>
                  <p className="font-mono text-[11px] break-all">
                    Reconciliation SHA-256: {report.reconciliationHash}
                  </p>
                </div>
              </div>
            </RevealSection>

            {/* Position Tallies */}
            <StaggerGroup className="space-y-7">
              {report.positions.map((pos) => (
                <StaggerItem key={pos.positionId}>
                  <section className="editorial-card overflow-hidden">
                    <div className="px-6 py-4 bg-nuesa-cream border-b border-nuesa-border flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h2 className="text-lg sm:text-xl font-bold text-nuesa-charcoal">
                          {pos.positionTitle}
                        </h2>
                        <p className="text-xs text-nuesa-muted mt-0.5">{pos.outcomeNote}</p>
                      </div>
                      <div className="text-xs font-mono text-nuesa-muted tabular-nums whitespace-nowrap">
                        {pos.ballotMode === 'uncontested' ? 'YES / NO' : 'Contested'} · Abstentions:{' '}
                        {pos.abstentionCount}
                      </div>
                    </div>

                    <div className="divide-y divide-nuesa-border">
                      {pos.entries.map((entry, idx) => (
                        <div key={entry.candidateId ?? idx} className="px-6 py-5 space-y-3">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div>
                              <span className="text-base font-semibold text-nuesa-charcoal">
                                {entry.displayName}
                              </span>
                              <span className="ml-2 text-xs font-mono text-nuesa-muted">
                                {entry.departmentCode}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-4 text-sm">
                              {pos.ballotMode === 'uncontested' ? (
                                <span className="font-mono text-xs text-nuesa-charcoal tabular-nums">
                                  YES: <strong>{entry.yesCount}</strong> · NO:{' '}
                                  <strong>{entry.noCount}</strong> ({entry.percentage.toFixed(1)}%
                                  YES)
                                </span>
                              ) : (
                                <span className="font-mono text-xs text-nuesa-charcoal tabular-nums">
                                  <strong>{entry.voteCount}</strong> votes (
                                  {entry.percentage.toFixed(1)}%)
                                </span>
                              )}
                              <span className="text-xs">
                                {entry.outcome === 'elected' && (
                                  <StatusText tone="success" label="Elected" />
                                )}
                                {entry.outcome === 'not_elected' && (
                                  <StatusText tone="neutral" label="Not Elected" />
                                )}
                                {entry.outcome === 'tied' && (
                                  <StatusText tone="warning" label="Tied — Not Elected" />
                                )}
                              </span>
                            </div>
                          </div>
                          <div className="h-2.5 w-full bg-nuesa-surface rounded-full overflow-hidden">
                            <AnimatedBar
                              percent={entry.percentage}
                              delay={idx * 0.06}
                              className={`rounded-full ${
                                entry.outcome === 'elected'
                                  ? 'bg-nuesa-green'
                                  : entry.outcome === 'tied'
                                    ? 'bg-[#D97706]'
                                    : 'bg-nuesa-charcoal'
                              }`}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                </StaggerItem>
              ))}
            </StaggerGroup>
          </div>
        )}
      </div>
    </div>
  );
}
