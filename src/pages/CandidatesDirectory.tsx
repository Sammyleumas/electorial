import { ArrowLeft, ArrowRight, Check, Scale, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { CandidatePortrait, StatusText } from '../components/Brand.tsx';
import { CandidateCompareModal } from '../components/CandidateCompareModal.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { apiFetch } from '../lib/api.ts';
import type { Department, Position, PublicCandidateProfile } from '../shared/types.ts';

export function CandidatesDirectoryPage({
  positions,
  departments,
  electionId,
  electionTitle,
  onNavigate,
}: {
  positions: Position[];
  departments: Department[];
  electionId: string;
  electionTitle: string;
  onNavigate: (next: AppRoute) => void;
}) {
  const [candidates, setCandidates] = useState<PublicCandidateProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedPosition, setSelectedPosition] = useState<string>('all');
  const [selectedDept, setSelectedDept] = useState<string>('all');
  const [compareList, setCompareList] = useState<PublicCandidateProfile[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareHint, setCompareHint] = useState<string | null>(null);

  const toggleCompare = (cand: PublicCandidateProfile) => {
    setCompareHint(null);
    setCompareList((prev) => {
      if (prev.some((c) => c.id === cand.id)) {
        return prev.filter((c) => c.id !== cand.id);
      }
      if (prev.length > 0 && prev[0].positionId !== cand.positionId) {
        setCompareHint(
          `Switched comparison to ${cand.positionTitle} (candidates can only be compared within the same position).`
        );
        return [cand];
      }
      if (prev.length >= 3) {
        setCompareHint('You can compare up to 3 candidates at a time.');
        return prev;
      }
      return [...prev, cand];
    });
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    const params = new URLSearchParams({ electionId });
    if (selectedPosition !== 'all') params.set('positionId', selectedPosition);
    if (selectedDept !== 'all') params.set('departmentId', selectedDept);
    if (search.trim()) params.set('q', search.trim());

    apiFetch<{ candidates: PublicCandidateProfile[] }>(`/api/public/candidates?${params.toString()}`)
      .then((res) => {
        if (!active) return;
        setCandidates(res.candidates);
        setError(null);
      })
      .catch((err: Error) => {
        if (!active) return;
        setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [electionId, selectedPosition, selectedDept, search]);

  const activePositions = useMemo(
    () => positions.filter((p) => (p.approvedCandidateCount ?? 0) > 0),
    [positions]
  );

  const grouped = useMemo(() => {
    const map = new Map<string, { positionTitle: string; mode: string; items: PublicCandidateProfile[] }>();
    for (const c of candidates) {
      const existing = map.get(c.positionId);
      const posMeta = positions.find((p) => p.id === c.positionId);
      const modeLabel =
        posMeta?.ballotMode === 'uncontested'
          ? 'Uncontested · YES / NO Ballot'
          : 'Contested · Single Selection';
      if (existing) {
        existing.items.push(c);
      } else {
        map.set(c.positionId, {
          positionTitle: c.positionTitle,
          mode: modeLabel,
          items: [c],
        });
      }
    }
    return Array.from(map.entries());
  }, [candidates, positions]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
      <div className="border-b border-[#E5E5E2] pb-8">
        <p className="text-xs text-[#5C5C58]">{electionTitle} · Public Directory (No Login Required)</p>
        <h1 className="mt-2 text-3xl sm:text-4xl font-bold text-[#242424]">
          Official Cleared Candidates
        </h1>
        <p className="mt-2 text-sm sm:text-base text-[#5C5C58] max-w-2xl leading-relaxed">
          Review biographies, leadership records, and full manifestos for every committee-approved candidate. Unapproved applicants and private contact details are never published. Viewing profiles does not grant voting access.
        </p>
      </div>

      {/* Search & Department Filter */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#5C5C58] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by candidate name, department, or keyword..."
            aria-label="Search candidates"
            className="w-full pl-9 pr-4 py-2.5 text-sm border border-[#E5E5E2] rounded-md bg-white focus:border-[#E7742B]"
          />
        </div>

        <div className="flex items-center gap-3">
          <label htmlFor="dept-filter" className="text-xs font-medium text-[#5C5C58] whitespace-nowrap">
            Department
          </label>
          <select
            id="dept-filter"
            value={selectedDept}
            onChange={(e) => setSelectedDept(e.target.value)}
            className="px-3 py-2 text-sm border border-[#E5E5E2] rounded-md bg-white focus:border-[#E7742B]"
          >
            <option value="all">All Participating Departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} — {d.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Interactive Position Filter Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1 bg-[#F7F7F5] border border-[#E5E5E2] rounded-lg">
        <button
          type="button"
          onClick={() => setSelectedPosition('all')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            selectedPosition === 'all'
              ? 'bg-white text-[#242424] font-semibold shadow-xs'
              : 'text-[#5C5C58] hover:text-[#242424]'
          }`}
        >
          All Positions
        </button>
        {activePositions.map((pos) => (
          <button
            key={pos.id}
            type="button"
            onClick={() => setSelectedPosition(pos.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              selectedPosition === pos.id
                ? 'bg-white text-[#242424] font-semibold shadow-xs'
                : 'text-[#5C5C58] hover:text-[#242424]'
            }`}
          >
            {pos.title}
          </button>
        ))}
      </div>

      {compareHint && (
        <div className="px-4 py-2.5 border border-[#E7742B]/40 bg-[#FFF7F2] text-xs text-[#242424] rounded-md flex items-center justify-between gap-3">
          <span>{compareHint}</span>
          <button
            type="button"
            onClick={() => setCompareHint(null)}
            aria-label="Dismiss hint"
            className="text-[#5C5C58] hover:text-[#242424] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Results */}
      {error && (
        <div className="p-4 border border-[#B91C1C]/30 bg-[#FEF2F2] text-sm text-[#B91C1C] rounded-md">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => (
            <div key={i} className="border border-[#E5E5E2] rounded-lg overflow-hidden">
              <div className="aspect-[3/4] bg-[#F7F7F5]" />
              <div className="p-5 space-y-2">
                <div className="h-4 w-1/2 bg-[#F7F7F5] rounded" />
                <div className="h-3 w-3/4 bg-[#F7F7F5] rounded" />
              </div>
            </div>
          ))}
        </div>
      ) : grouped.length === 0 ? (
        <div className="py-16 text-center border border-[#E5E5E2] rounded-lg bg-[#F7F7F5]">
          <p className="text-base font-semibold text-[#242424]">No matching published candidates</p>
          <p className="mt-1 text-sm text-[#5C5C58]">
            Try clearing your search query or switching the department or position filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setSelectedDept('all');
              setSelectedPosition('all');
            }}
            className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-[#242424] rounded-md cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="space-y-14">
          {grouped.map(([posId, group]) => (
            <section key={posId} aria-labelledby={`pos-${posId}`}>
              <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-4 border-b border-[#E5E5E2]">
                <h2 id={`pos-${posId}`} className="text-xl sm:text-2xl font-bold text-[#242424]">
                  {group.positionTitle}
                </h2>
                <p className="text-xs text-[#5C5C58]">
                  <span className="font-mono tabular-nums">{group.items.length}</span> approved · {group.mode}
                </p>
              </div>

              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-7">
                {group.items.map((cand) => (
                  <article
                    key={cand.id}
                    onClick={() => onNavigate({ page: 'candidate-detail', candidateId: cand.id })}
                    className="group border border-[#E5E5E2] rounded-lg overflow-hidden bg-white hover:border-[#E7742B] transition-colors cursor-pointer flex flex-col"
                  >
                    <CandidatePortrait
                      name={cand.displayName}
                      departmentCode={cand.departmentCode}
                      photoUrl={cand.photoUrl}
                    />
                    <div className="p-5 flex-1 flex flex-col">
                      <div className="text-xs text-[#5C5C58] flex flex-wrap items-center gap-1.5">
                        <StatusText tone="accent" label={cand.positionTitle} />
                        <span aria-hidden="true">·</span>
                        <span>{cand.departmentCode}</span>
                        {cand.academicLevel && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{cand.academicLevel}L</span>
                          </>
                        )}
                      </div>

                      <h3 className="mt-1.5 text-lg font-bold text-[#242424] group-hover:text-[#E7742B] transition-colors">
                        {cand.displayName}
                      </h3>
                      <p className="text-xs text-[#5C5C58]">{cand.departmentName}</p>

                      <p className="mt-3 text-sm text-[#242424] leading-relaxed line-clamp-2">
                        {cand.shortBiography}
                      </p>
                      <p className="mt-2 text-xs text-[#5C5C58] leading-relaxed line-clamp-2 flex-1">
                        {cand.manifestoIntro}
                      </p>

                      <div className="mt-5 pt-4 border-t border-[#E5E5E2] flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#E7742B] group-hover:underline inline-flex items-center gap-1">
                          View Full Manifesto
                          <ArrowRight className="w-3.5 h-3.5" />
                        </span>
                        {group.items.length >= 2 ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleCompare(cand);
                            }}
                            className={`px-2.5 py-1 text-[11px] font-semibold rounded border inline-flex items-center gap-1 transition-colors cursor-pointer ${
                              compareList.some((c) => c.id === cand.id)
                                ? 'border-[#242424] bg-[#242424] text-white'
                                : 'border-[#E5E5E2] bg-[#F7F7F5] text-[#242424] hover:border-[#242424]'
                            }`}
                          >
                            {compareList.some((c) => c.id === cand.id) ? (
                              <>
                                <Check className="w-3 h-3" />
                                Selected
                              </>
                            ) : (
                              <>
                                <Scale className="w-3 h-3" />
                                Compare
                              </>
                            )}
                          </button>
                        ) : (
                          <span className="text-xs text-[#1E822C] font-medium">Cleared</span>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Sticky Bottom Comparison Tray */}
      {compareList.length > 0 && (
        <div className="sticky bottom-4 z-30 border border-[#242424] bg-white rounded-lg p-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-[#242424] inline-flex items-center gap-1.5">
              <Scale className="w-4 h-4 text-[#E7742B]" />
              {compareList[0].positionTitle}:
            </span>
            <span className="font-mono text-[#5C5C58] tabular-nums">
              {compareList.length}/3 selected
            </span>
            <span className="text-[#5C5C58] hidden md:inline">
              ({compareList.map((c) => c.displayName).join(', ')})
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setCompareList([]);
                setCompareHint(null);
              }}
              className="px-3 py-1.5 text-xs font-medium text-[#5C5C58] hover:text-[#242424] border border-[#E5E5E2] rounded-md cursor-pointer"
            >
              Clear
            </button>
            <button
              type="button"
              disabled={compareList.length < 2}
              onClick={() => setCompareOpen(true)}
              className="px-4 py-1.5 text-xs font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-md cursor-pointer disabled:opacity-50"
            >
              {compareList.length < 2
                ? 'Select 1 more to compare'
                : `Compare (${compareList.length})`}
            </button>
          </div>
        </div>
      )}

      {compareOpen && compareList.length >= 2 && (
        <CandidateCompareModal
          candidates={compareList}
          onClose={() => setCompareOpen(false)}
          onRemove={(id) => {
            setCompareList((prev) => {
              const next = prev.filter((c) => c.id !== id);
              if (next.length < 2) setCompareOpen(false);
              return next;
            });
          }}
          onViewProfile={(candidateId) =>
            onNavigate({ page: 'candidate-detail', candidateId })
          }
        />
      )}
    </div>
  );
}

export function CandidateDetailPage({
  candidateId,
  onNavigate,
}: {
  candidateId: string;
  onNavigate: (next: AppRoute) => void;
}) {
  const [candidate, setCandidate] = useState<PublicCandidateProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch<{ candidate: PublicCandidateProfile }>(`/api/public/candidates/${encodeURIComponent(candidateId)}`)
      .then((res) => {
        if (!active) return;
        setCandidate(res.candidate);
        setError(null);
      })
      .catch((err: Error) => {
        if (!active) return;
        setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [candidateId]);

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-16 text-sm text-[#5C5C58]">
        Loading official candidate profile…
      </div>
    );
  }

  if (error || !candidate) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-16 space-y-4">
        <p className="text-base font-semibold text-[#242424]">Candidate profile unavailable</p>
        <p className="text-sm text-[#5C5C58]">{error ?? 'This profile is not publicly published.'}</p>
        <button
          type="button"
          onClick={() => onNavigate({ page: 'candidates' })}
          className="inline-flex items-center gap-2 text-sm font-semibold text-[#E7742B] hover:underline cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Candidates Directory
        </button>
      </div>
    );
  }

  const manifestoParagraphs = candidate.fullManifesto.split(/\n\n+/).filter(Boolean);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      <button
        type="button"
        onClick={() => onNavigate({ page: 'candidates' })}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-[#5C5C58] hover:text-[#242424] mb-8 cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Candidates Directory
      </button>

      {/* Asymmetric Editorial Split: 35% Portrait & Metadata / 65% Manifesto & Plans */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
        <aside className="lg:col-span-4 space-y-6">
          <div className="border border-[#E5E5E2] rounded-lg overflow-hidden bg-white">
            <CandidatePortrait
              name={candidate.displayName}
              departmentCode={candidate.departmentCode}
              photoUrl={candidate.photoUrl}
            />
          </div>

          <dl className="divide-y divide-[#E5E5E2] border-y border-[#E5E5E2] text-sm">
            <div className="py-3 flex justify-between gap-3">
              <dt className="text-[#5C5C58]">Position</dt>
              <dd className="font-semibold text-[#242424] text-right">{candidate.positionTitle}</dd>
            </div>
            <div className="py-3 flex justify-between gap-3">
              <dt className="text-[#5C5C58]">Department</dt>
              <dd className="font-medium text-[#242424] text-right">{candidate.departmentName}</dd>
            </div>
            {candidate.academicLevel && (
              <div className="py-3 flex justify-between gap-3">
                <dt className="text-[#5C5C58]">Academic Level</dt>
                <dd className="font-mono text-[#242424] tabular-nums">{candidate.academicLevel}L</dd>
              </div>
            )}
            <div className="py-3 flex justify-between gap-3">
              <dt className="text-[#5C5C58]">Screening Status</dt>
              <dd>
                <StatusText tone="success" label="Approved & Published" />
              </dd>
            </div>
          </dl>

          <p className="text-xs text-[#5C5C58] leading-relaxed">
            Private records including phone numbers, email addresses, matriculation numbers, and biometric references are strictly withheld from public candidate profiles.
          </p>
        </aside>

        <div className="lg:col-span-8 space-y-10">
          <div className="border-b border-[#E5E5E2] pb-6">
            <p className="text-xs font-semibold text-[#C85A17]">
              Official Candidate Manifesto · {candidate.positionTitle}
            </p>
            <h1 className="mt-2 text-3xl sm:text-4xl font-bold text-[#242424]">
              {candidate.displayName}
            </h1>
            <p className="mt-3 text-base text-[#5C5C58] leading-relaxed max-w-prose">
              {candidate.manifestoIntro}
            </p>
          </div>

          <section className="space-y-3">
            <h2 className="text-lg font-bold text-[#242424]">Biography</h2>
            <p className="text-sm sm:text-base text-[#242424] leading-relaxed max-w-prose">
              {candidate.shortBiography}
            </p>
          </section>

          {candidate.leadershipExperience && (
            <section className="space-y-3">
              <h2 className="text-lg font-bold text-[#242424]">Leadership Experience</h2>
              <p className="text-sm sm:text-base text-[#5C5C58] leading-relaxed max-w-prose">
                {candidate.leadershipExperience}
              </p>
            </section>
          )}

          <section className="space-y-4">
            <h2 className="text-lg font-bold text-[#242424]">Full Manifesto</h2>
            <div className="space-y-4 max-w-prose">
              {manifestoParagraphs.map((para, i) => (
                <p key={i} className="text-sm sm:text-base text-[#242424] leading-7">
                  {para}
                </p>
              ))}
            </div>
          </section>

          {candidate.proposedPlans.length > 0 && (
            <section className="space-y-4 pt-6 border-t border-[#E5E5E2]">
              <h2 className="text-lg font-bold text-[#242424]">Proposed Action Plans</h2>
              <ol className="space-y-3">
                {candidate.proposedPlans.map((plan, idx) => (
                  <li
                    key={idx}
                    className="p-4 border border-[#E5E5E2] rounded-lg bg-[#F7F7F5] flex items-start gap-3"
                  >
                    <span className="font-mono text-xs font-semibold text-[#E7742B] tabular-nums mt-0.5">
                      {String(idx + 1).padStart(2, '0')}.
                    </span>
                    <span className="text-sm text-[#242424] leading-relaxed">{plan}</span>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
