import { FileText, Lock, Printer } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import {
  ElectionResultBoard,
  type ResultBoardPosition,
} from '../components/ElectionResultBoard.tsx';
import {
  HeroEntrance,
  RevealSection,
  SPRING_SNAPPY,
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

  const boardPositions = useMemo<ResultBoardPosition[]>(() => {
    if (!report) return [];
    return report.positions.map((pos) => ({
      positionId: pos.positionId,
      positionTitle: pos.positionTitle,
      displayOrder: pos.displayOrder,
      ballotMode: pos.ballotMode,
      totalVotesCast: pos.totalBallotsForPosition,
      abstentionCount: pos.abstentionCount,
      subtitleNote: pos.outcomeNote,
      candidates: pos.entries.map((entry, idx) => {
        const decisive = entry.yesCount + entry.noCount;
        const yesPct = decisive > 0 ? (entry.yesCount / decisive) * 100 : entry.percentage;
        const noPct = decisive > 0 ? (entry.noCount / decisive) * 100 : Math.max(0, 100 - yesPct);
        return {
          candidateId: entry.candidateId ?? `${pos.positionId}-${idx}`,
          displayName: entry.displayName,
          departmentCode: entry.departmentCode,
          photoUrl: entry.photoUrl,
          voteCount: entry.voteCount,
          percentage: entry.percentage,
          yesCount: entry.yesCount,
          yesPercentage: yesPct,
          noCount: entry.noCount,
          noPercentage: noPct,
          statusLabel:
            entry.outcome === 'elected'
              ? 'Elected'
              : entry.outcome === 'tied'
                ? 'Tied'
                : 'Not Elected',
          statusTone:
            entry.outcome === 'elected'
              ? 'success'
              : entry.outcome === 'tied'
                ? 'warning'
                : 'neutral',
        };
      }),
    }));
  }, [report]);

  return (
    <div className="bg-[#F6F6F3] min-h-[calc(100vh-140px)]">
      <header className="bg-white no-print">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-14 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <HeroEntrance delay={0} y={14}>
            <p className="text-sm font-bold uppercase tracking-[0.12em] text-nuesa-orange">
              Official Verification &amp; Publication Archive
            </p>
            <h1 className="mt-1.5 text-3xl sm:text-5xl font-extrabold tracking-[-0.03em] text-nuesa-charcoal">
              Published Election Results
            </h1>
          </HeroEntrance>

          <HeroEntrance delay={0.08} y={12} className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Select election"
              value={selectedElectionId}
              onChange={(e) => setSelectedElectionId(e.target.value)}
              className="px-4 min-h-[48px] text-base rounded-xl bg-[#F5F5F2] focus:outline-none"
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
                <div className="inline-flex p-1 bg-[#F5F5F2] rounded-xl">
                  {(
                    [
                      ['summary', 'Results Board'],
                      ['certificate', 'Declaration Sheet'],
                    ] as const
                  ).map(([modeKey, label]) => {
                    const active = viewMode === modeKey;
                    return (
                      <button
                        key={modeKey}
                        type="button"
                        onClick={() => setViewMode(modeKey)}
                        className={`relative px-4 min-h-[40px] text-sm font-medium rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'text-nuesa-charcoal font-bold'
                            : 'text-nuesa-muted hover:text-nuesa-charcoal'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="results-view-mode"
                            transition={SPRING_SNAPPY}
                            className="absolute inset-0 bg-white rounded-lg shadow-xs"
                          />
                        )}
                        <span className="relative z-10 inline-flex items-center gap-1.5">
                          {modeKey === 'certificate' && <FileText className="w-4 h-4" />}
                          {label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-2 px-5 min-h-[48px] text-sm sm:text-base font-semibold bg-[#242424] text-white rounded-xl hover:bg-black transition-colors cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  Print Official PDF
                </button>
              </>
            )}
          </HeroEntrance>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
        {loading ? (
          <p className="text-base text-nuesa-muted text-center py-10">Checking publication record…</p>
        ) : isLocked || !report ? (
          <RevealSection>
            <div className="p-10 sm:p-14 rounded-2xl bg-white shadow-sm text-center space-y-3">
              <div className="h-14 w-14 rounded-2xl bg-[#F5F5F2] flex items-center justify-center mx-auto">
                <Lock className="w-6 h-6 text-nuesa-muted" />
              </div>
              <h2 className="text-xl sm:text-2xl font-bold text-nuesa-charcoal">
                Results Not Yet Published
              </h2>
              <p className="text-base text-nuesa-muted max-w-lg mx-auto leading-relaxed">{message}</p>
            </div>
          </RevealSection>
        ) : viewMode === 'certificate' ? (
          <OfficialResultCertificate report={report} />
        ) : (
          <ElectionResultBoard
            electionTitle={report.electionTitle}
            academicSession={report.academicSession}
            statusLabel="Officially Published"
            totalBallotsCast={report.totalAnonymousBallots}
            turnoutPercentage={report.turnoutPercentage}
            accreditedRoll={report.totalAccredited}
            totalRegistered={report.totalEligible}
            positions={boardPositions}
            subHeaderNote={`Published ${formatDateTime(report.publishedAt)} · Verified by ${report.verifiedByName} · Approved by ${report.approvedByName} · Hash: ${report.reconciliationHash.slice(0, 16)}…`}
          />
        )}
      </div>
    </div>
  );
}
