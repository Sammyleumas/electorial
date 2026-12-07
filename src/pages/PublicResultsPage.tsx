import { CheckCircle2, FileText, Lock, Printer } from 'lucide-react';
import { useEffect, useState } from 'react';
import { StatusText } from '../components/Brand.tsx';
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
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#E5E5E2] pb-6">
        <div>
          <p className="text-xs text-[#5C5C58]">Official Verification & Publication Archive</p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold text-[#242424]">
            Published Election Results
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-3 no-print">
          <select
            aria-label="Select election"
            value={selectedElectionId}
            onChange={(e) => setSelectedElectionId(e.target.value)}
            className="px-3 py-2 text-sm border border-[#E5E5E2] rounded-md bg-white focus:border-[#E7742B]"
          >
            {elections.map((e) => (
              <option key={e.id} value={e.id}>
                {e.academicSession} — {e.title} {e.status === 'published' ? '(Published)' : '(Sealed)'}
              </option>
            ))}
          </select>
          {report && (
            <>
              <button
                type="button"
                onClick={() =>
                  setViewMode(viewMode === 'certificate' ? 'summary' : 'certificate')
                }
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium border rounded-md cursor-pointer ${
                  viewMode === 'certificate'
                    ? 'border-[#242424] bg-[#242424] text-white'
                    : 'border-[#E5E5E2] bg-white text-[#242424] hover:border-[#242424]'
                }`}
              >
                <FileText className="w-4 h-4" />
                {viewMode === 'certificate' ? 'Standard View' : 'Declaration Sheet'}
              </button>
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
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                Print Official PDF
              </button>
            </>
          )}
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-[#5C5C58]">Checking publication record…</p>
      ) : isLocked || !report ? (
        <div className="p-10 border border-[#E5E5E2] rounded-lg bg-[#F7F7F5] text-center space-y-3">
          <Lock className="w-7 h-7 text-[#5C5C58] mx-auto" />
          <h2 className="text-lg font-bold text-[#242424]">Results Not Yet Published</h2>
          <p className="text-sm text-[#5C5C58] max-w-lg mx-auto leading-relaxed">{message}</p>
        </div>
      ) : viewMode === 'certificate' ? (
        <OfficialResultCertificate report={report} />
      ) : (
        <div className="space-y-10">
          {/* Reconciliation & Authorization Header */}
          <div className="p-6 border border-[#E5E5E2] rounded-lg bg-[#F7F7F5] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#1E822C]">
                <CheckCircle2 className="w-4 h-4" />
                Officially Verified & Published
              </div>
              <span className="font-mono text-xs text-[#5C5C58] tabular-nums">
                Published {formatDateTime(report.publishedAt)}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 pt-2 border-t border-[#E5E5E2]">
              <div>
                <p className="text-xs text-[#5C5C58]">Eligible Voters</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#242424] tabular-nums">
                  {report.totalEligible}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#5C5C58]">Accredited Voters</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#242424] tabular-nums">
                  {report.totalAccredited}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#5C5C58]">Accepted Ballots</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#242424] tabular-nums">
                  {report.totalAnonymousBallots}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#5C5C58]">Accredited Turnout</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#242424] tabular-nums">
                  {report.turnoutPercentage.toFixed(1)}%
                </p>
              </div>
            </div>

            <div className="text-xs text-[#5C5C58] space-y-1 pt-2 border-t border-[#E5E5E2]">
              <p>{report.reconciliationNotes}</p>
              <p>
                Verified by <strong className="text-[#242424]">{report.verifiedByName}</strong> · Authorized for publication by{' '}
                <strong className="text-[#242424]">{report.approvedByName}</strong>
              </p>
              <p className="font-mono text-[11px] break-all">
                Reconciliation SHA-256: {report.reconciliationHash}
              </p>
            </div>
          </div>

          {/* Position Tallies */}
          <div className="space-y-8">
            {report.positions.map((pos) => (
              <section key={pos.positionId} className="border border-[#E5E5E2] rounded-lg overflow-hidden bg-white">
                <div className="px-6 py-4 bg-[#F7F7F5] border-b border-[#E5E5E2] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-bold text-[#242424]">{pos.positionTitle}</h2>
                    <p className="text-xs text-[#5C5C58] mt-0.5">{pos.outcomeNote}</p>
                  </div>
                  <div className="text-xs font-mono text-[#5C5C58] tabular-nums whitespace-nowrap">
                    {pos.ballotMode === 'uncontested' ? 'YES / NO' : 'Contested'} · Abstentions: {pos.abstentionCount}
                  </div>
                </div>

                <div className="divide-y divide-[#E5E5E2]">
                  {pos.entries.map((entry, idx) => (
                    <div key={entry.candidateId ?? idx} className="px-6 py-4 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <span className="text-base font-semibold text-[#242424]">{entry.displayName}</span>
                          <span className="ml-2 text-xs font-mono text-[#5C5C58]">{entry.departmentCode}</span>
                        </div>
                        <div className="flex items-center gap-4 text-sm">
                          {pos.ballotMode === 'uncontested' ? (
                            <span className="font-mono text-xs text-[#242424] tabular-nums">
                              YES: <strong>{entry.yesCount}</strong> · NO: <strong>{entry.noCount}</strong> ({entry.percentage.toFixed(1)}% YES)
                            </span>
                          ) : (
                            <span className="font-mono text-xs text-[#242424] tabular-nums">
                              <strong>{entry.voteCount}</strong> votes ({entry.percentage.toFixed(1)}%)
                            </span>
                          )}
                          <span className="text-xs">
                            {entry.outcome === 'elected' && <StatusText tone="success" label="Elected" />}
                            {entry.outcome === 'not_elected' && <StatusText tone="neutral" label="Not Elected" />}
                            {entry.outcome === 'tied' && <StatusText tone="warning" label="Tied — Not Elected" />}
                          </span>
                        </div>
                      </div>
                      <div className="h-2 w-full bg-[#F7F7F5] rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${Math.min(100, Math.max(0, entry.percentage))}%`,
                            backgroundColor:
                              entry.outcome === 'elected'
                                ? '#25A937'
                                : entry.outcome === 'tied'
                                  ? '#D97706'
                                  : '#242424',
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
