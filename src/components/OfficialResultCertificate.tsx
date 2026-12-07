import { formatDateTime } from '../lib/api.ts';
import type { ResultPublicationReport } from '../shared/types.ts';
import { NuesaLogo } from './Brand.tsx';

interface OfficialResultCertificateProps {
  report: ResultPublicationReport;
}

export function OfficialResultCertificate({ report }: OfficialResultCertificateProps) {
  const isOfficial = Boolean(report.published);

  const winnersSummary = report.positions.map((pos) => {
    const elected = pos.entries.filter((e) => e.outcome === 'elected');
    const tied = pos.entries.filter((e) => e.outcome === 'tied');
    let outcomeLabel = 'No Winner Declared';
    let detail = pos.outcomeNote;

    if (elected.length === 1) {
      const w = elected[0];
      outcomeLabel = `${w.displayName} (${w.departmentCode})`;
      detail =
        pos.ballotMode === 'uncontested'
          ? `YES: ${w.yesCount} / NO: ${w.noCount} (${w.percentage.toFixed(1)}% YES)`
          : `${w.voteCount} votes (${w.percentage.toFixed(1)}%)`;
    } else if (tied.length > 0) {
      outcomeLabel = `Tied (${tied.map((t) => t.displayName).join(' / ')})`;
      detail = 'Refer to Electoral Committee tie-break procedure';
    }

    return {
      positionId: pos.positionId,
      positionTitle: pos.positionTitle,
      ballotMode: pos.ballotMode === 'uncontested' ? 'Uncontested' : 'Contested',
      outcomeLabel,
      detail,
      abstentions: pos.abstentionCount,
    };
  });

  return (
    <article className="bg-white border-2 border-[#242424] rounded-none sm:rounded-xs p-6 sm:p-10 space-y-8 text-[#242424] print:border print:p-6">
      {/* Formal Institutional Letterhead */}
      <header className="border-b-2 border-[#242424] pb-6 text-center space-y-3">
        <div className="flex justify-center">
          <NuesaLogo size={56} />
        </div>
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#5C5C58]">
            Federal University Wukari · Faculty of Engineering
          </p>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight uppercase text-[#242424]">
            Nigerian Universities Engineering Students Association (NUESA)
          </h2>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#E7742B]">
            Independent Electoral Committee — Official Return &amp; Declaration of Results
          </p>
        </div>

        <div className="pt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs">
          <span
            className={`px-2.5 py-0.5 border font-mono text-[11px] font-bold uppercase tracking-wider ${
              isOfficial
                ? 'border-[#25A937] text-[#1E822C] bg-[#F0FDF4]'
                : 'border-[#E7742B] text-[#9A3412] bg-[#FFF7ED]'
            }`}
          >
            {isOfficial ? 'OFFICIALLY PUBLISHED RETURN' : 'DRAFT — NOT YET PUBLISHED'}
          </span>
          <span className="font-mono text-[#5C5C58] tabular-nums">
            Session: <strong className="text-[#242424]">{report.academicSession}</strong>
          </span>
          <span className="font-mono text-[#5C5C58] tabular-nums">
            Ref: <strong className="text-[#242424]">{report.electionId.toUpperCase()}</strong>
          </span>
        </div>
      </header>

      {/* Election Title & Turnout Reconciliation Box */}
      <section className="space-y-4">
        <div className="text-center space-y-1">
          <h3 className="text-lg font-bold text-[#242424]">{report.electionTitle}</h3>
          <p className="text-xs text-[#5C5C58] font-mono tabular-nums">
            {report.publishedAt
              ? `Published on ${formatDateTime(report.publishedAt)} (Trusted Server Time)`
              : report.verifiedAt
                ? `Reconciled on ${formatDateTime(report.verifiedAt)} (Pending Final Publication)`
                : `Generated on ${formatDateTime(new Date().toISOString())}`}
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 border border-[#242424] divide-y sm:divide-y-0 sm:divide-x divide-[#242424] text-center">
          <div className="p-3.5">
            <p className="text-[10px] uppercase tracking-wider text-[#5C5C58] font-semibold">
              Eligible Register
            </p>
            <p className="mt-1 font-mono text-xl font-bold tabular-nums">{report.totalEligible}</p>
          </div>
          <div className="p-3.5">
            <p className="text-[10px] uppercase tracking-wider text-[#5C5C58] font-semibold">
              Accredited Voters
            </p>
            <p className="mt-1 font-mono text-xl font-bold tabular-nums">
              {report.totalAccredited}
            </p>
          </div>
          <div className="p-3.5">
            <p className="text-[10px] uppercase tracking-wider text-[#5C5C58] font-semibold">
              Accepted Ballots
            </p>
            <p className="mt-1 font-mono text-xl font-bold tabular-nums">
              {report.totalAnonymousBallots}
            </p>
          </div>
          <div className="p-3.5 bg-[#F7F7F5]">
            <p className="text-[10px] uppercase tracking-wider text-[#5C5C58] font-semibold">
              Accredited Turnout
            </p>
            <p className="mt-1 font-mono text-xl font-bold tabular-nums">
              {report.turnoutPercentage.toFixed(1)}%
            </p>
          </div>
        </div>
      </section>

      {/* Summary of Declared Outcomes */}
      <section className="space-y-2.5">
        <h4 className="text-xs font-bold uppercase tracking-wider text-[#242424] border-b border-[#242424] pb-1.5">
          Section A — Summary of Declared Outcomes
        </h4>
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse border border-[#E5E5E2]">
            <thead>
              <tr className="bg-[#F7F7F5] border-b border-[#242424] text-left">
                <th className="py-2.5 px-3 font-bold">Office / Position</th>
                <th className="py-2.5 px-3 font-bold">Ballot Mode</th>
                <th className="py-2.5 px-3 font-bold">Declared Winner / Status</th>
                <th className="py-2.5 px-3 font-bold text-right">Winning Tally</th>
                <th className="py-2.5 px-3 font-bold text-right">Abstentions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5E2]">
              {winnersSummary.map((row) => (
                <tr key={row.positionId}>
                  <td className="py-2.5 px-3 font-semibold text-[#242424]">{row.positionTitle}</td>
                  <td className="py-2.5 px-3 text-[#5C5C58]">{row.ballotMode}</td>
                  <td className="py-2.5 px-3 font-semibold text-[#242424]">{row.outcomeLabel}</td>
                  <td className="py-2.5 px-3 font-mono tabular-nums text-right text-[#242424]">
                    {row.detail}
                  </td>
                  <td className="py-2.5 px-3 font-mono tabular-nums text-right text-[#5C5C58]">
                    {row.abstentions}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Detailed Position-by-Position Tallies */}
      <section className="space-y-4">
        <h4 className="text-xs font-bold uppercase tracking-wider text-[#242424] border-b border-[#242424] pb-1.5">
          Section B — Detailed Position-by-Position Tallies
        </h4>
        <div className="space-y-4">
          {report.positions.map((pos, idx) => (
            <div
              key={pos.positionId}
              className="border border-[#E5E5E2] break-inside-avoid"
            >
              <div className="px-3.5 py-2 bg-[#F7F7F5] border-b border-[#E5E5E2] flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-[#242424]">
                  {String(idx + 1).padStart(2, '0')}. {pos.positionTitle}
                </span>
                <span className="font-mono text-[11px] text-[#5C5C58] tabular-nums">
                  {pos.ballotMode === 'uncontested' ? 'YES / NO Ballot' : 'Contested Ballot'} ·
                  Abstentions: {pos.abstentionCount}
                </span>
              </div>
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E5E2] text-[11px] text-[#5C5C58] text-left">
                    <th className="py-2 px-3.5 font-semibold">Candidate</th>
                    <th className="py-2 px-3.5 font-semibold">Dept</th>
                    <th className="py-2 px-3.5 font-semibold text-right">
                      {pos.ballotMode === 'uncontested' ? 'YES / NO' : 'Votes'}
                    </th>
                    <th className="py-2 px-3.5 font-semibold text-right">Share</th>
                    <th className="py-2 px-3.5 font-semibold text-right">Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E2]">
                  {pos.entries.map((entry, eIdx) => (
                    <tr key={entry.candidateId ?? eIdx}>
                      <td className="py-2 px-3.5 font-medium text-[#242424]">
                        {entry.displayName}
                      </td>
                      <td className="py-2 px-3.5 font-mono text-[#5C5C58]">
                        {entry.departmentCode}
                      </td>
                      <td className="py-2 px-3.5 font-mono tabular-nums text-right">
                        {pos.ballotMode === 'uncontested'
                          ? `${entry.yesCount} YES / ${entry.noCount} NO`
                          : entry.voteCount}
                      </td>
                      <td className="py-2 px-3.5 font-mono tabular-nums text-right">
                        {entry.percentage.toFixed(1)}%
                      </td>
                      <td className="py-2 px-3.5 text-right font-semibold uppercase text-[10px] tracking-wide">
                        {entry.outcome === 'elected' ? (
                          <span className="text-[#1E822C]">Elected</span>
                        ) : entry.outcome === 'tied' ? (
                          <span className="text-[#9A3412]">Tied</span>
                        ) : (
                          <span className="text-[#5C5C58]">Not Elected</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      </section>

      {/* Reconciliation Attestation & Cryptographic Integrity Hash */}
      <section className="border border-[#E5E5E2] bg-[#F7F7F5] p-4 space-y-2 text-xs break-inside-avoid">
        <p className="font-bold uppercase tracking-wider text-[11px] text-[#242424]">
          Section C — Official Attestation &amp; Integrity Checksum
        </p>
        <p className="text-[#242424] leading-relaxed">
          We, the undersigned members of the NUESA Independent Electoral Committee, Faculty of Engineering, hereby certify that the electronic ballots counted above were reconciled against the immutable participation ledger in accordance with DEPT-VOTE rules and secret-ballot isolation guarantees. {report.reconciliationNotes}
        </p>
        <div className="pt-1 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-[#5C5C58]">
          <p>
            Verified in System by:{' '}
            <strong className="text-[#242424]">{report.verifiedByName || 'Pending'}</strong>
          </p>
          <p>
            Authorized for Publication by:{' '}
            <strong className="text-[#242424]">{report.approvedByName || 'Pending'}</strong>
          </p>
        </div>
        <p className="font-mono text-[10px] text-[#5C5C58] break-all pt-1 border-t border-[#E5E5E2]">
          Reconciliation SHA-256: <strong className="text-[#242424]">{report.reconciliationHash}</strong>
        </p>
      </section>

      {/* Official Committee Signature Blocks */}
      <section className="pt-6 grid grid-cols-1 sm:grid-cols-3 gap-8 text-xs break-inside-avoid">
        {[
          {
            role: 'Electoral Committee Chairperson',
            sub: report.approvedByName || 'Name & Signature',
          },
          {
            role: 'Returning Officer / Secretary',
            sub: report.verifiedByName || 'Name & Signature',
          },
          {
            role: 'Faculty Staff Adviser / Witness',
            sub: 'Name, Signature & Stamp',
          },
        ].map((sig) => (
          <div key={sig.role} className="space-y-2">
            <div className="h-12 border-b border-[#242424]" />
            <p className="font-bold text-[#242424]">{sig.role}</p>
            <p className="text-[11px] text-[#5C5C58]">{sig.sub}</p>
            <p className="text-[11px] font-mono text-[#5C5C58] pt-1">Date: ____ / ____ / 20____</p>
          </div>
        ))}
      </section>

      <footer className="border-t border-[#E5E5E2] pt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#5C5C58]">
        <span>DEPT-VOTE · Official Electronic Election Declaration Sheet</span>
        <span>Voter identities are permanently detached from anonymous ballots.</span>
      </footer>
    </article>
  );
}
