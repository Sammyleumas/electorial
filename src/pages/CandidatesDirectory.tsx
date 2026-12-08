import { ArrowLeft, ArrowRight, Check, Scale, Search, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { CandidatePortrait, StatusText } from '../components/Brand.tsx';
import { CandidateCompareModal } from '../components/CandidateCompareModal.tsx';
import {
  EASE_OUT_EXPO,
  HeroEntrance,
  RevealSection,
  SPRING_SNAPPY,
  StaggerGroup,
  StaggerItem,
  TIMINGS,
} from '../components/MotionPrimitives.tsx';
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

    apiFetch<{ candidates: PublicCandidateProfile[] }>(
      `/api/public/candidates?${params.toString()}`
    )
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
    const map = new Map<
      string,
      { positionTitle: string; mode: string; items: PublicCandidateProfile[] }
    >();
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
    <div>
      <header className="bg-editorial-header border-b border-nuesa-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16">
          <HeroEntrance delay={0} y={10}>
            <p className="text-xs text-nuesa-muted">
              {electionTitle} · Public Directory (No Login Required)
            </p>
          </HeroEntrance>
          <HeroEntrance delay={0.06} y={16}>
            <h1 className="mt-2 text-3xl sm:text-5xl font-bold tracking-[-0.03em] text-nuesa-charcoal">
              Official Cleared Candidates
            </h1>
          </HeroEntrance>
          <HeroEntrance delay={0.12} y={14}>
            <p className="mt-3 text-sm sm:text-base text-nuesa-muted max-w-2xl leading-relaxed">
              Review biographies, leadership records, and full manifestos for every
              committee-approved candidate. Unapproved applicants and private contact details are
              never published. Viewing profiles does not grant voting access.
            </p>
          </HeroEntrance>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12 space-y-8">
        {/* Search & Department Filter */}
        <div className="editorial-card p-4 sm:p-5 space-y-4">
          <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-nuesa-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by candidate name, department, or keyword..."
                aria-label="Search candidates"
                className="w-full pl-10 pr-4 min-h-[44px] text-sm border border-nuesa-border rounded-[var(--radius-control)] bg-white focus:border-nuesa-orange transition-colors"
              />
            </div>

            <div className="flex items-center gap-3">
              <label
                htmlFor="dept-filter"
                className="text-xs font-medium text-nuesa-muted whitespace-nowrap"
              >
                Department
              </label>
              <select
                id="dept-filter"
                value={selectedDept}
                onChange={(e) => setSelectedDept(e.target.value)}
                className="px-3.5 min-h-[44px] text-sm border border-nuesa-border rounded-[var(--radius-control)] bg-white focus:border-nuesa-orange transition-colors flex-1 md:flex-none"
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
          <div className="flex flex-wrap gap-1 p-1 bg-nuesa-surface border border-nuesa-border rounded-xl">
            <button
              type="button"
              onClick={() => setSelectedPosition('all')}
              className={`relative px-3.5 min-h-[38px] text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                selectedPosition === 'all'
                  ? 'text-nuesa-charcoal font-semibold'
                  : 'text-nuesa-muted hover:text-nuesa-charcoal'
              }`}
            >
              {selectedPosition === 'all' && (
                <motion.span
                  layoutId="candidate-position-tab"
                  transition={SPRING_SNAPPY}
                  className="absolute inset-0 bg-white rounded-lg shadow-xs border border-nuesa-border/60"
                />
              )}
              <span className="relative z-10">All Positions</span>
            </button>
            {activePositions.map((pos) => {
              const active = selectedPosition === pos.id;
              return (
                <button
                  key={pos.id}
                  type="button"
                  onClick={() => setSelectedPosition(pos.id)}
                  className={`relative px-3.5 min-h-[38px] text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'text-nuesa-charcoal font-semibold'
                      : 'text-nuesa-muted hover:text-nuesa-charcoal'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="candidate-position-tab"
                      transition={SPRING_SNAPPY}
                      className="absolute inset-0 bg-white rounded-lg shadow-xs border border-nuesa-border/60"
                    />
                  )}
                  <span className="relative z-10">{pos.title}</span>
                </button>
              );
            })}
          </div>
        </div>

        <AnimatePresence>
          {compareHint && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: TIMINGS.fast, ease: EASE_OUT_EXPO }}
              className="px-4 py-3 border border-nuesa-orange/40 bg-nuesa-orange-tint text-xs text-nuesa-charcoal rounded-xl flex items-center justify-between gap-3"
            >
              <span>{compareHint}</span>
              <button
                type="button"
                onClick={() => setCompareHint(null)}
                aria-label="Dismiss hint"
                className="text-nuesa-muted hover:text-nuesa-charcoal cursor-pointer p-1"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Results */}
        {error && (
          <div className="p-4 border border-[#B91C1C]/30 bg-[#FEF2F2] text-sm text-[#B91C1C] rounded-xl">
            {error}
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3].map((i) => (
              <div key={i} className="editorial-card overflow-hidden">
                <div className="aspect-[3/4] bg-nuesa-surface animate-pulse" />
                <div className="p-5 space-y-2.5">
                  <div className="h-4 w-1/2 bg-nuesa-surface rounded animate-pulse" />
                  <div className="h-3 w-3/4 bg-nuesa-surface rounded animate-pulse" />
                </div>
              </div>
            ))}
          </div>
        ) : grouped.length === 0 ? (
          <div className="py-16 text-center rounded-[var(--radius-panel)] border border-nuesa-border bg-editorial-soft">
            <p className="text-base font-semibold text-nuesa-charcoal">
              No matching published candidates
            </p>
            <p className="mt-1 text-sm text-nuesa-muted">
              Try clearing your search query or switching the department or position filter.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setSelectedDept('all');
                setSelectedPosition('all');
              }}
              className="mt-5 px-5 min-h-[42px] text-xs font-semibold text-white bg-nuesa-charcoal hover:bg-black rounded-[var(--radius-control)] transition-colors cursor-pointer"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="space-y-16">
            {grouped.map(([posId, group]) => (
              <section key={posId} aria-labelledby={`pos-${posId}`}>
                <RevealSection className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-4 border-b border-nuesa-border">
                  <h2
                    id={`pos-${posId}`}
                    className="text-xl sm:text-2xl font-bold tracking-[-0.02em] text-nuesa-charcoal"
                  >
                    {group.positionTitle}
                  </h2>
                  <p className="text-xs text-nuesa-muted">
                    <span className="font-mono tabular-nums font-semibold text-nuesa-charcoal">
                      {group.items.length}
                    </span>{' '}
                    approved · {group.mode}
                  </p>
                </RevealSection>

                <StaggerGroup className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                  {group.items.map((cand) => {
                    const isCompared = compareList.some((c) => c.id === cand.id);
                    return (
                      <StaggerItem key={cand.id}>
                        <article
                          onClick={() =>
                            onNavigate({ page: 'candidate-detail', candidateId: cand.id })
                          }
                          className="group editorial-card editorial-card-interactive overflow-hidden hover:border-nuesa-orange cursor-pointer flex flex-col h-full"
                        >
                          <div className="overflow-hidden">
                            <div className="transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.03]">
                              <CandidatePortrait
                                name={cand.displayName}
                                departmentCode={cand.departmentCode}
                                photoUrl={cand.photoUrl}
                              />
                            </div>
                          </div>
                          <div className="p-5 flex-1 flex flex-col">
                            <div className="text-xs text-nuesa-muted flex flex-wrap items-center gap-1.5">
                              <StatusText tone="accent" label={cand.positionTitle} />
                              <span aria-hidden="true">·</span>
                              <span>{cand.departmentCode}</span>
                              {cand.academicLevel && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    {cand.academicLevel}L
                                  </span>
                                </>
                              )}
                            </div>

                            <h3 className="mt-1.5 text-lg font-bold text-nuesa-charcoal group-hover:text-nuesa-orange transition-colors">
                              {cand.displayName}
                            </h3>
                            <p className="text-xs text-nuesa-muted">{cand.departmentName}</p>

                            <p className="mt-3 text-sm text-nuesa-charcoal leading-relaxed line-clamp-2">
                              {cand.shortBiography}
                            </p>
                            <p className="mt-2 text-xs text-nuesa-muted leading-relaxed line-clamp-2 flex-1">
                              {cand.manifestoIntro}
                            </p>

                            <div className="mt-5 pt-4 border-t border-nuesa-border/80 flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-nuesa-orange inline-flex items-center gap-1">
                                View Full Manifesto
                                <ArrowRight className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
                              </span>
                              {group.items.length >= 2 ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleCompare(cand);
                                  }}
                                  className={`px-3 min-h-[34px] text-[11px] font-semibold rounded-lg border inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                    isCompared
                                      ? 'border-nuesa-charcoal bg-nuesa-charcoal text-white'
                                      : 'border-nuesa-border bg-nuesa-surface text-nuesa-charcoal hover:border-nuesa-charcoal'
                                  }`}
                                >
                                  {isCompared ? (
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
                      </StaggerItem>
                    );
                  })}
                </StaggerGroup>
              </section>
            ))}
          </div>
        )}

        {/* Animated Sticky Bottom Comparison Tray */}
        <AnimatePresence>
          {compareList.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 20, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 16, scale: 0.98 }}
              transition={{ duration: TIMINGS.base, ease: EASE_OUT_EXPO }}
              className="sticky bottom-4 z-30 border border-nuesa-charcoal/90 bg-white/95 backdrop-blur-md shadow-[var(--shadow-card-hover)] rounded-2xl p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-nuesa-charcoal inline-flex items-center gap-1.5">
                  <Scale className="w-4 h-4 text-nuesa-orange" />
                  {compareList[0].positionTitle}:
                </span>
                <span className="font-mono text-nuesa-muted tabular-nums">
                  {compareList.length}/3 selected
                </span>
                <span className="text-nuesa-muted hidden md:inline">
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
                  className="px-3.5 min-h-[38px] text-xs font-medium text-nuesa-muted hover:text-nuesa-charcoal border border-nuesa-border rounded-[var(--radius-control)] cursor-pointer"
                >
                  Clear
                </button>
                <button
                  type="button"
                  disabled={compareList.length < 2}
                  onClick={() => setCompareOpen(true)}
                  className="px-4 min-h-[38px] text-xs font-semibold text-white bg-nuesa-orange hover:bg-nuesa-orange-hover rounded-[var(--radius-control)] cursor-pointer disabled:opacity-50"
                >
                  {compareList.length < 2
                    ? 'Select 1 more to compare'
                    : `Compare (${compareList.length})`}
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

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
    apiFetch<{ candidate: PublicCandidateProfile }>(
      `/api/public/candidates/${encodeURIComponent(candidateId)}`
    )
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
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-16 text-sm text-nuesa-muted">
        Loading official candidate profile…
      </div>
    );
  }

  if (error || !candidate) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-16 space-y-4">
        <p className="text-base font-semibold text-nuesa-charcoal">Candidate profile unavailable</p>
        <p className="text-sm text-nuesa-muted">
          {error ?? 'This profile is not publicly published.'}
        </p>
        <button
          type="button"
          onClick={() => onNavigate({ page: 'candidates' })}
          className="inline-flex items-center gap-2 text-sm font-semibold text-nuesa-orange hover:underline cursor-pointer min-h-[44px]"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Candidates Directory
        </button>
      </div>
    );
  }

  const manifestoParagraphs = candidate.fullManifesto.split(/\n\n+/).filter(Boolean);

  return (
    <div className="bg-editorial-header/40">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14">
        <button
          type="button"
          onClick={() => onNavigate({ page: 'candidates' })}
          className="group inline-flex items-center gap-1.5 text-sm font-medium text-nuesa-muted hover:text-nuesa-charcoal mb-8 cursor-pointer min-h-[44px]"
        >
          <ArrowLeft className="w-4 h-4 transition-transform duration-150 group-hover:-translate-x-0.5" />
          Back to Candidates Directory
        </button>

        {/* Asymmetric Editorial Split: Portrait & Metadata / Manifesto & Plans */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
          <HeroEntrance delay={0.04} y={16} className="lg:col-span-4 space-y-6 lg:sticky lg:top-24">
            <div className="editorial-card overflow-hidden">
              <CandidatePortrait
                name={candidate.displayName}
                departmentCode={candidate.departmentCode}
                photoUrl={candidate.photoUrl}
              />
            </div>

            <dl className="editorial-card divide-y divide-nuesa-border px-5 text-sm">
              <div className="py-3.5 flex justify-between gap-3">
                <dt className="text-nuesa-muted">Position</dt>
                <dd className="font-semibold text-nuesa-charcoal text-right">
                  {candidate.positionTitle}
                </dd>
              </div>
              <div className="py-3.5 flex justify-between gap-3">
                <dt className="text-nuesa-muted">Department</dt>
                <dd className="font-medium text-nuesa-charcoal text-right">
                  {candidate.departmentName}
                </dd>
              </div>
              {candidate.academicLevel && (
                <div className="py-3.5 flex justify-between gap-3">
                  <dt className="text-nuesa-muted">Academic Level</dt>
                  <dd className="font-mono text-nuesa-charcoal tabular-nums">
                    {candidate.academicLevel}L
                  </dd>
                </div>
              )}
              <div className="py-3.5 flex justify-between gap-3">
                <dt className="text-nuesa-muted">Screening Status</dt>
                <dd>
                  <StatusText tone="success" label="Approved & Published" />
                </dd>
              </div>
            </dl>

            <p className="text-xs text-nuesa-muted leading-relaxed">
              Private records including phone numbers, email addresses, matriculation numbers, and
              biometric references are strictly withheld from public candidate profiles.
            </p>
          </HeroEntrance>

          <HeroEntrance delay={0.1} y={18} className="lg:col-span-8 space-y-10">
            <div className="border-b border-nuesa-border pb-7">
              <p className="text-xs font-semibold text-[#C85A17]">
                Official Candidate Manifesto · {candidate.positionTitle}
              </p>
              <h1 className="mt-2 text-3xl sm:text-5xl font-bold tracking-[-0.03em] text-nuesa-charcoal leading-[1.08]">
                {candidate.displayName}
              </h1>
              <p className="mt-4 text-base sm:text-lg text-nuesa-muted leading-relaxed max-w-prose">
                {candidate.manifestoIntro}
              </p>
            </div>

            <section className="space-y-3">
              <h2 className="text-lg font-bold text-nuesa-charcoal">Biography</h2>
              <p className="text-sm sm:text-base text-nuesa-charcoal leading-relaxed max-w-prose">
                {candidate.shortBiography}
              </p>
            </section>

            {candidate.leadershipExperience && (
              <section className="space-y-3">
                <h2 className="text-lg font-bold text-nuesa-charcoal">Leadership Experience</h2>
                <p className="text-sm sm:text-base text-nuesa-muted leading-relaxed max-w-prose">
                  {candidate.leadershipExperience}
                </p>
              </section>
            )}

            <section className="space-y-4">
              <h2 className="text-lg font-bold text-nuesa-charcoal">Full Manifesto</h2>
              <div className="space-y-4 max-w-prose">
                {manifestoParagraphs.map((para, i) => (
                  <p key={i} className="text-sm sm:text-base text-nuesa-charcoal leading-7">
                    {para}
                  </p>
                ))}
              </div>
            </section>

            {candidate.proposedPlans.length > 0 && (
              <section className="space-y-4 pt-6 border-t border-nuesa-border">
                <h2 className="text-lg font-bold text-nuesa-charcoal">Proposed Action Plans</h2>
                <ol className="space-y-3">
                  {candidate.proposedPlans.map((plan, idx) => (
                    <li
                      key={idx}
                      className="editorial-card p-4 sm:p-5 bg-nuesa-cream/80 flex items-start gap-3.5"
                    >
                      <span className="font-mono text-xs font-semibold text-nuesa-orange tabular-nums mt-0.5 shrink-0">
                        {String(idx + 1).padStart(2, '0')}.
                      </span>
                      <span className="text-sm text-nuesa-charcoal leading-relaxed">{plan}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </HeroEntrance>
        </div>
      </div>
    </div>
  );
}
