import { Award, CheckSquare, IdCard, PieChart, Search, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { NuesaLogo } from './Brand.tsx';

export interface ResultBoardCandidate {
  candidateId: string;
  displayName: string;
  departmentCode: string;
  photoUrl: string | null;
  voteCount: number;
  percentage: number;
  yesCount: number;
  yesPercentage: number;
  noCount: number;
  noPercentage: number;
  statusLabel?: string | null;
  statusTone?: 'success' | 'warning' | 'neutral' | 'accent';
  marginNote?: string | null;
}

export interface ResultBoardPosition {
  positionId: string;
  positionTitle: string;
  displayOrder: number;
  ballotMode: 'contested' | 'uncontested';
  totalVotesCast: number;
  abstentionCount?: number;
  subtitleNote?: string | null;
  flagNote?: string | null;
  candidates: ResultBoardCandidate[];
}

export interface ElectionResultBoardProps {
  electionTitle: string;
  academicSession?: string;
  statusLabel?: string;
  isLive?: boolean;
  totalBallotsCast: number;
  turnoutPercentage: number;
  accreditedRoll: number;
  totalRegistered: number;
  positions: ResultBoardPosition[];
  headerRight?: React.ReactNode;
  subHeaderNote?: string;
  showPrintLetterhead?: boolean;
  footerLabel?: string;
  hideFilters?: boolean;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatBoardPct(value: number): string {
  if (!Number.isFinite(value)) return '0%';
  return Number.isInteger(value) ? `${value}%` : `${value.toFixed(1)}%`;
}

function CandidateAvatar({ name, photoUrl }: { name: string; photoUrl: string | null }) {
  const [imgFailed, setImgFailed] = useState(false);

  if (photoUrl && !imgFailed) {
    return (
      <img
        src={photoUrl}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="w-16 h-16 sm:w-[72px] sm:h-[72px] rounded-full object-cover object-top bg-[#F0F0EC] shrink-0 shadow-xs"
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className="w-16 h-16 sm:w-[72px] sm:h-[72px] rounded-full bg-gradient-to-br from-[#F4F4F0] to-[#E6E6E0] dark:from-[#232A36] dark:to-[#1B212B] text-[#242424] font-bold text-xl flex items-center justify-center shrink-0 shadow-xs"
    >
      {getInitials(name)}
    </div>
  );
}

export function ElectionResultBoard({
  electionTitle,
  academicSession,
  statusLabel,
  isLive = false,
  totalBallotsCast,
  turnoutPercentage,
  accreditedRoll,
  totalRegistered,
  positions,
  headerRight,
  subHeaderNote,
  showPrintLetterhead = true,
  footerLabel = 'NUESA Independent Electoral Commission',
  hideFilters = false,
}: ElectionResultBoardProps) {
  const [query, setQuery] = useState('');
  const [selectedPositionId, setSelectedPositionId] = useState<string>('all');

  const orderedPositions = useMemo(
    () => [...positions].sort((a, b) => a.displayOrder - b.displayOrder),
    [positions]
  );

  const totalCandidates = useMemo(
    () => orderedPositions.reduce((sum, pos) => sum + pos.candidates.length, 0),
    [orderedPositions]
  );

  const filteredPositions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orderedPositions.filter((pos) => {
      if (selectedPositionId !== 'all' && pos.positionId !== selectedPositionId) {
        return false;
      }
      if (!q) return true;
      if (pos.positionTitle.toLowerCase().includes(q)) return true;
      return pos.candidates.some(
        (c) =>
          c.displayName.toLowerCase().includes(q) ||
          c.departmentCode.toLowerCase().includes(q)
      );
    });
  }, [orderedPositions, query, selectedPositionId]);

  const statusToneClasses: Record<NonNullable<ResultBoardCandidate['statusTone']>, string> = {
    success: 'text-[#1E822C]',
    warning: 'text-[#B45309]',
    accent: 'text-[#C25A19]',
    neutral: 'text-[#5C5C58]',
  };

  return (
    <div className="space-y-6 text-[#1A1A18]">
      {/* Institutional Header */}
      {showPrintLetterhead && (
        <div className="bg-white rounded-2xl p-6 sm:p-8 shadow-sm print-exact print-avoid-break">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="flex items-center gap-4 sm:gap-5">
              <NuesaLogo size={58} />
              <div className="space-y-1">
                <p className="text-sm font-bold uppercase tracking-[0.12em] text-[#1E822C]">
                  E-Voting Portal · DEPT-VOTE
                </p>
                <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#1A1A18] leading-tight">
                  {electionTitle}
                </h2>
                <p className="text-base text-[#5C5C58]">
                  {academicSession ? `Academic Session ${academicSession}` : 'NUESA Faculty of Engineering'}
                  {statusLabel ? ` · ${statusLabel}` : ''}
                </p>
              </div>
            </div>

            {headerRight && (
              <div className="flex flex-wrap items-center gap-2.5 shrink-0 no-print">
                {headerRight}
              </div>
            )}
          </div>

          {(subHeaderNote || isLive) && (
            <div className="mt-5 pt-4 bg-[#F8F8F5] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm text-[#4A4A46]">
              <span>{subHeaderNote}</span>
              {isLive && (
                <span className="font-bold text-[#1E822C] uppercase tracking-wide text-xs sm:text-sm">
                  Live Tabulation Active
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* 4-Card Summary KPI Grid (2x2 on mobile, 4x1 on desktop) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 print-avoid-break">
        <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs sm:text-sm font-bold uppercase tracking-wide text-[#5C5C58]">
              Total Ballots Cast
            </p>
            <CheckSquare className="w-6 h-6 text-[#1E822C] shrink-0" />
          </div>
          <p className="text-4xl sm:text-5xl font-extrabold tracking-tight text-[#1A1A18] tabular-nums leading-none">
            {totalBallotsCast.toLocaleString()}
          </p>
          <p className="text-sm text-[#5C5C58] leading-snug">
            Verified student ballots recorded
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs sm:text-sm font-bold uppercase tracking-wide text-[#5C5C58]">
              Voter Turnout Rate
            </p>
            <PieChart className="w-6 h-6 text-[#2563EB] shrink-0" />
          </div>
          <p className="text-4xl sm:text-5xl font-extrabold tracking-tight text-[#1E822C] tabular-nums leading-none">
            {formatBoardPct(turnoutPercentage)}
          </p>
          <p className="text-sm text-[#5C5C58] leading-snug">
            of accredited voter electorate
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs sm:text-sm font-bold uppercase tracking-wide text-[#5C5C58]">
              Accredited Roll
            </p>
            <Users className="w-6 h-6 text-[#D97706] shrink-0" />
          </div>
          <p className="text-4xl sm:text-5xl font-extrabold tracking-tight text-[#1A1A18] tabular-nums leading-none">
            {accreditedRoll.toLocaleString()}
          </p>
          <p className="text-sm text-[#5C5C58] leading-snug">
            {totalRegistered.toLocaleString()} total registered students
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs sm:text-sm font-bold uppercase tracking-wide text-[#5C5C58]">
              Executive Offices
            </p>
            <Award className="w-6 h-6 text-[#0284C7] shrink-0" />
          </div>
          <p className="text-4xl sm:text-5xl font-extrabold tracking-tight text-[#1A1A18] tabular-nums leading-none">
            {orderedPositions.length}
          </p>
          <p className="text-sm text-[#5C5C58] leading-snug">
            {totalCandidates} certified candidate{totalCandidates === 1 ? '' : 's'} running
          </p>
        </div>
      </div>

      {/* Filter Bar & Portfolio Tabs (screen only) */}
      {!hideFilters && orderedPositions.length > 0 && (
        <div className="bg-white rounded-2xl p-4 sm:p-5 shadow-sm space-y-4 no-print">
          <div className="relative">
            <Search className="w-5 h-5 text-[#5C5C58] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by candidate name or position title..."
              aria-label="Filter by candidate name or position title"
              className="w-full min-h-[50px] pl-12 pr-4 rounded-xl bg-[#F5F5F2] text-base text-[#1A1A18] placeholder:text-[#6B6B66] focus:outline-none focus:ring-2 focus:ring-[#1E822C]/40"
            />
          </div>

          <div
            className="flex items-center gap-2 overflow-x-auto pb-1"
            role="tablist"
            aria-label="Filter results by office"
          >
            <button
              type="button"
              role="tab"
              aria-selected={selectedPositionId === 'all'}
              onClick={() => setSelectedPositionId('all')}
              className={`px-4 min-h-[42px] rounded-full text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                selectedPositionId === 'all'
                  ? 'bg-[#EEF8F0] text-[#1E822C]'
                  : 'bg-[#F5F5F2] text-[#3A3A36] hover:bg-[#EAEAE4]'
              }`}
            >
              All Portfolios ({orderedPositions.length})
            </button>
            {orderedPositions.map((pos) => {
              const active = selectedPositionId === pos.positionId;
              return (
                <button
                  key={pos.positionId}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedPositionId(pos.positionId)}
                  className={`px-4 min-h-[42px] rounded-full text-sm font-semibold uppercase whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#EEF8F0] text-[#1E822C]'
                      : 'bg-[#F5F5F2] text-[#3A3A36] hover:bg-[#EAEAE4]'
                  }`}
                >
                  {pos.positionTitle}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Numbered Portfolio Result Cards */}
      <div className="space-y-6">
        {filteredPositions.length === 0 ? (
          <div className="bg-white rounded-2xl p-10 text-center text-base text-[#5C5C58] shadow-sm">
            No matching positions or candidates found for your filter.
          </div>
        ) : (
          filteredPositions.map((pos) => {
            const globalIndex =
              orderedPositions.findIndex((p) => p.positionId === pos.positionId) + 1;
            const isUncontested = pos.ballotMode === 'uncontested' && pos.candidates.length === 1;

            return (
              <article
                key={pos.positionId}
                className="bg-white rounded-2xl p-5 sm:p-7 shadow-sm space-y-5 print-avoid-break"
              >
                {/* Portfolio Header */}
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 bg-[#FAF9F6] -mx-5 sm:-mx-7 -mt-5 sm:-mt-7 px-5 sm:px-7 pt-5 sm:pt-6 rounded-t-2xl">
                  <div className="flex items-baseline gap-3 min-w-0">
                    <span className="text-base sm:text-lg font-bold text-[#7A7A74] tabular-nums shrink-0">
                      {globalIndex}
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-xl sm:text-2xl font-extrabold uppercase tracking-wide text-[#1A1A18] leading-snug">
                        {pos.positionTitle}
                      </h3>
                      {pos.subtitleNote && (
                        <p className="text-sm text-[#5C5C58] mt-0.5">{pos.subtitleNote}</p>
                      )}
                    </div>
                  </div>
                  <div className="text-sm sm:text-base font-bold text-[#1A1A18] bg-white px-4 py-1.5 rounded-full shadow-xs tabular-nums whitespace-nowrap shrink-0">
                    {pos.totalVotesCast.toLocaleString()} Vote{pos.totalVotesCast === 1 ? '' : 's'} Cast
                  </div>
                </div>

                {pos.flagNote && (
                  <p className="text-sm sm:text-base font-semibold text-[#9A3412] bg-[#FDF2EA] rounded-xl px-4 py-3">
                    {pos.flagNote}
                  </p>
                )}

                {/* Candidate Rows or Empty State */}
                {pos.candidates.length === 0 ? (
                  <p className="py-8 text-center text-base sm:text-lg text-[#5C5C58]">
                    No candidates registered for this office.
                  </p>
                ) : isUncontested ? (
                  (() => {
                    const cand = pos.candidates[0];
                    const yesPct = Math.min(100, Math.max(0, cand.yesPercentage));
                    const noPct = Math.min(100, Math.max(0, cand.noPercentage));
                    return (
                      <div className="space-y-4">
                        <div className="bg-[#FAF9F6] rounded-2xl p-4 sm:p-5 space-y-5">
                          <div className="flex items-center gap-4 sm:gap-5">
                            <CandidateAvatar name={cand.displayName} photoUrl={cand.photoUrl} />
                            <div className="min-w-0 flex-1 space-y-1">
                              <p className="text-lg sm:text-xl font-extrabold uppercase text-[#1A1A18] leading-snug">
                                {cand.displayName}
                              </p>
                              <p className="text-sm font-mono text-[#5C5C58] inline-flex items-center gap-1.5 flex-wrap">
                                <IdCard className="w-4 h-4 shrink-0" />
                                <span>{cand.departmentCode}</span>
                                <span aria-hidden="true">·</span>
                                <span className="font-sans font-medium">Uncontested (YES / NO)</span>
                                {cand.statusLabel && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span
                                      className={`font-sans font-bold ${
                                        statusToneClasses[cand.statusTone ?? 'neutral']
                                      }`}
                                    >
                                      {cand.statusLabel}
                                    </span>
                                  </>
                                )}
                              </p>
                            </div>
                          </div>

                          <div className="grid sm:grid-cols-2 gap-4">
                            <div className="bg-white rounded-xl p-4 shadow-xs space-y-2.5">
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-lg font-extrabold text-[#1E822C]">YES</span>
                                <div className="flex items-baseline gap-2.5">
                                  <span className="text-3xl font-extrabold text-[#1A1A18] tabular-nums leading-none">
                                    {cand.yesCount.toLocaleString()}
                                  </span>
                                  <span className="text-sm sm:text-base font-bold text-[#1E822C] bg-[#EEF8F0] px-2.5 py-0.5 rounded-lg tabular-nums">
                                    {formatBoardPct(cand.yesPercentage)}
                                  </span>
                                </div>
                              </div>
                              <div className="w-full h-3 bg-[#EFEFEA] rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-[#25A937] rounded-full print-exact transition-all duration-500"
                                  style={{ width: `${yesPct}%` }}
                                  role="progressbar"
                                  aria-valuenow={cand.yesPercentage}
                                  aria-valuemin={0}
                                  aria-valuemax={100}
                                  aria-label={`YES votes for ${cand.displayName}`}
                                />
                              </div>
                            </div>

                            <div className="bg-white rounded-xl p-4 shadow-xs space-y-2.5">
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-lg font-extrabold text-[#242424]">NO</span>
                                <div className="flex items-baseline gap-2.5">
                                  <span className="text-3xl font-extrabold text-[#1A1A18] tabular-nums leading-none">
                                    {cand.noCount.toLocaleString()}
                                  </span>
                                  <span className="text-sm sm:text-base font-bold text-[#242424] bg-[#F4F4F0] px-2.5 py-0.5 rounded-lg tabular-nums">
                                    {formatBoardPct(cand.noPercentage)}
                                  </span>
                                </div>
                              </div>
                              <div className="w-full h-3 bg-[#EFEFEA] rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-[#242424] rounded-full print-exact transition-all duration-500"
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
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <div className="space-y-3.5">
                    {pos.candidates.map((cand) => {
                      const pct = Math.min(100, Math.max(0, cand.percentage));
                      return (
                        <div
                          key={cand.candidateId}
                          className="bg-[#FAF9F6] rounded-2xl p-4 sm:p-5 space-y-3"
                        >
                          <div className="flex items-center justify-between gap-4">
                            <div className="flex items-center gap-4 sm:gap-5 min-w-0">
                              <CandidateAvatar name={cand.displayName} photoUrl={cand.photoUrl} />
                              <div className="min-w-0 space-y-1">
                                <p className="text-lg sm:text-xl font-extrabold uppercase text-[#1A1A18] leading-snug break-words">
                                  {cand.displayName}
                                </p>
                                <p className="text-sm font-mono text-[#5C5C58] inline-flex items-center gap-1.5 flex-wrap">
                                  <IdCard className="w-4 h-4 shrink-0" />
                                  <span>{cand.departmentCode}</span>
                                  {cand.statusLabel && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span
                                        className={`font-sans font-bold ${
                                          statusToneClasses[cand.statusTone ?? 'neutral']
                                        }`}
                                      >
                                        {cand.statusLabel}
                                      </span>
                                    </>
                                  )}
                                  {cand.marginNote && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-sans text-[#5C5C58]">
                                        {cand.marginNote}
                                      </span>
                                    </>
                                  )}
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-col items-end gap-1.5 shrink-0">
                              <span className="text-3xl sm:text-4xl font-extrabold text-[#1A1A18] tabular-nums leading-none">
                                {cand.voteCount.toLocaleString()}
                              </span>
                              <span className="text-sm sm:text-base font-bold text-[#1A1A18] bg-white px-3 py-1 rounded-lg shadow-xs tabular-nums leading-none">
                                {formatBoardPct(cand.percentage)}
                              </span>
                            </div>
                          </div>

                          <div className="w-full h-2.5 bg-[#EAEAE4] rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full print-exact transition-all duration-500 ${
                                cand.statusTone === 'success'
                                  ? 'bg-[#25A937]'
                                  : cand.statusTone === 'warning'
                                    ? 'bg-[#D97706]'
                                    : 'bg-[#E7742B]'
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

                {typeof pos.abstentionCount === 'number' && pos.abstentionCount > 0 && (
                  <p className="text-sm text-[#5C5C58] text-right tabular-nums">
                    Abstentions: {pos.abstentionCount.toLocaleString()}
                  </p>
                )}
              </article>
            );
          })
        )}
      </div>

      {/* Institutional Footer */}
      <footer className="pt-6 pb-2 text-center space-y-1.5 print-avoid-break">
        <div className="inline-flex items-center gap-2.5 text-base font-bold text-[#1A1A18]">
          <NuesaLogo size={26} />
          <span>{footerLabel}</span>
        </div>
        <p className="text-sm text-[#5C5C58]">
          Faculty of Engineering · Powered by DEPT-VOTE · Aggregate counts only (zero voter identities)
        </p>
      </footer>
    </div>
  );
}
