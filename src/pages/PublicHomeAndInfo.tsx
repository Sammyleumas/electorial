import {
  ArrowRight,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
  User,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useState } from 'react';
import { CandidatePortrait, NuesaLogo, StatusText } from '../components/Brand.tsx';
import { HeroCarousel } from '../components/HeroCarousel.tsx';
import {
  HeroEntrance,
  RevealSection,
  SPRING_SNAPPY,
  StaggerGroup,
  StaggerItem,
} from '../components/MotionPrimitives.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { RegistrationCountdown } from '../components/RegistrationCountdown.tsx';
import { formatDateTime, formatShortDate } from '../lib/api.ts';
import {
  ELECTION_STATUS_LABELS,
  type Announcement,
  type AuthSessionUser,
  type Department,
  type Election,
  type Faculty,
  type Position,
  type PublicCandidateProfile,
} from '../shared/types.ts';

function portalTargetFor(user?: AuthSessionUser | null): AppRoute {
  if (!user) return { page: 'login-student' };
  if (user.kind === 'student') return { page: 'portal-student' };
  if (user.kind === 'candidate') return { page: 'portal-candidate' };
  return { page: 'portal-admin' };
}

export interface PublicOverviewData {
  faculty: Faculty;
  departments: Department[];
  elections: Election[];
  activeElection: Election | null;
  positions: Position[];
  summary: {
    eligibleStudentsCount: number;
    participatingDepartmentsCount: number;
    approvedCandidatesCount: number;
    positionsCount: number;
  };
  announcements: Announcement[];
  serverTimeIso: string;
  registrationStatus?: 'open' | 'closed';
}

export function HomePage({
  overview,
  featuredCandidates,
  sessionUser,
  onNavigate,
}: {
  overview: PublicOverviewData;
  featuredCandidates: PublicCandidateProfile[];
  sessionUser?: AuthSessionUser | null;
  onNavigate: (next: AppRoute) => void;
}) {
  const active = overview.activeElection;
  const portalTarget = portalTargetFor(sessionUser);

  return (
    <div>
      {/* Full-bleed Hero Slideshow Background with overlaid write-up */}
      <section className="border-b border-nuesa-border">
        <HeroCarousel
          variant="background"
          facultyName={overview.faculty.name}
          tagline={overview.faculty.tagline}
        >
          <div className="max-w-2xl space-y-5 sm:space-y-6">
            <HeroEntrance delay={0} y={10}>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-white/80">
                <span className="font-semibold text-white">
                  NUESA Faculty of Engineering
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {active?.academicSession ?? '2025/2026'} Session
                </span>
                {active && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`font-semibold ${
                        active.status === 'voting_open' || active.status === 'accreditation_open'
                          ? 'text-[#6EE787]'
                          : 'text-[#FDBA74]'
                      }`}
                    >
                      {ELECTION_STATUS_LABELS[active.status]}
                    </span>
                  </>
                )}
              </div>
            </HeroEntrance>

            <HeroEntrance delay={0.07} y={18}>
              <h1 className="font-display text-[clamp(2.2rem,4.4vw,3.75rem)] font-bold tracking-[-0.03em] text-white leading-[1.06]">
                Transparent electronic elections for every engineering student.
              </h1>
            </HeroEntrance>

            <HeroEntrance delay={0.14} y={16}>
              <p className="text-base sm:text-[17px] text-white/85 leading-relaxed max-w-xl">
                DEPT-VOTE manages candidate screening, official register verification,
                administrator-controlled student approval, anonymous balloting, and audited result
                publication across all six participating departments.
              </p>
            </HeroEntrance>

            <HeroEntrance delay={0.19} y={12}>
              <p className="text-sm text-[#FDBA74] font-medium">
                {overview.faculty.tagline}
              </p>
            </HeroEntrance>

            <HeroEntrance delay={0.24} y={14}>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'candidates' })}
                  className="group inline-flex items-center justify-center gap-2 px-6 min-h-[48px] text-sm font-semibold text-white bg-nuesa-orange hover:bg-nuesa-orange-hover active:scale-[0.98] rounded-[var(--radius-control)] shadow-sm transition-[background-color,transform,box-shadow] duration-150 cursor-pointer whitespace-nowrap"
                >
                  Explore Candidates
                  <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate(portalTarget)}
                  className="inline-flex items-center justify-center gap-2 px-6 min-h-[48px] text-sm font-semibold text-nuesa-charcoal bg-white hover:bg-nuesa-cream active:scale-[0.98] rounded-[var(--radius-control)] shadow-sm transition-[background-color,transform] duration-150 cursor-pointer whitespace-nowrap"
                >
                  {sessionUser ? (
                    <>
                      <User className="w-4 h-4 text-nuesa-orange shrink-0" />
                      <span className="truncate max-w-[200px]">{sessionUser.fullName}</span>
                    </>
                  ) : (
                    'Accredit or Vote'
                  )}
                </button>
              </div>
            </HeroEntrance>
          </div>
        </HeroCarousel>

        {/* Live voting status banner + countdowns and 4-column summary strip */}
        <div className="bg-white border-t border-nuesa-border">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12 space-y-8">
            {active?.status === 'voting_open' ? (
              <div className="rounded-2xl bg-[#242424] text-white p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6 border border-[#242424]">
                <div className="space-y-2 max-w-2xl">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#6EE787]">
                    Live Election Status · {active.academicSession}
                  </p>
                  <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                    VOTING HAS COMMENCED!
                  </h2>
                  <p className="text-sm sm:text-base text-white/85 leading-relaxed">
                    The NUESA Faculty Election is now open. Eligible students can proceed to cast
                    their votes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'voting' })}
                  className="inline-flex items-center justify-center gap-2 px-7 min-h-[52px] text-sm font-bold uppercase tracking-wide text-white bg-[#25A937] hover:bg-[#1E822C] rounded-xl transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  ENTER VOTING PORTAL
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            ) : active ? (
              <div className="rounded-2xl bg-nuesa-surface border border-nuesa-border p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wider text-nuesa-muted">
                    Election Status · {active.academicSession}
                  </p>
                  <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-nuesa-charcoal">
                    VOTING IS CURRENTLY CLOSED
                  </h2>
                  <p className="text-sm text-nuesa-muted">
                    Eligible students will be able to access the Voting portal once the Electoral
                    Committee opens voting.
                  </p>
                </div>
              </div>
            ) : null}

            {active && (
              <RevealSection delay={0.08} className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <RegistrationCountdown
                  kind="registration"
                  opensAtIso={active.accreditationOpensAt || active.candidateRegOpensAt}
                  closesAtIso={active.accreditationClosesAt || active.candidateRegClosesAt}
                  serverTimeIso={overview.serverTimeIso}
                  label="Student & Candidate Registration Window"
                  variant="card"
                  ctaLabel={sessionUser ? 'Open My Portal' : undefined}
                  onActionClick={() => onNavigate(portalTarget)}
                />
                <RegistrationCountdown
                  kind="voting"
                  opensAtIso={active.votingOpensAt}
                  closesAtIso={active.votingClosesAt}
                  serverTimeIso={overview.serverTimeIso}
                  label="Electronic Voting Window"
                  variant="card"
                  ctaLabel={
                    active.status === 'voting_open'
                      ? 'ENTER VOTING PORTAL'
                      : sessionUser
                        ? 'Open My Portal'
                        : 'Voter Login'
                  }
                  onActionClick={() =>
                    onNavigate(active.status === 'voting_open' ? { page: 'voting' } : portalTarget)
                  }
                />
              </RevealSection>
            )}

            <StaggerGroup className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
              {[
                {
                  label: 'Registered Eligible Voters',
                  value: overview.summary.eligibleStudentsCount,
                  sub: 'Official faculty student register',
                },
                {
                  label: 'Participating Departments',
                  value: overview.summary.participatingDepartmentsCount,
                  sub: overview.departments.map((d) => d.code).join(' · '),
                },
                {
                  label: 'Approved Candidates',
                  value: overview.summary.approvedCandidatesCount,
                  sub: 'Cleared for public review',
                },
                {
                  label: 'Active Ballot Positions',
                  value: overview.summary.positionsCount,
                  sub: 'Contested & uncontested races',
                },
              ].map((stat) => (
                <StaggerItem key={stat.label}>
                  <div className="editorial-card p-5 sm:p-6 h-full">
                    <p className="text-xs font-medium text-nuesa-muted">{stat.label}</p>
                    <p className="mt-2 font-mono text-3xl sm:text-[2.1rem] font-semibold tracking-tight text-nuesa-charcoal tabular-nums">
                      {stat.value}
                    </p>
                    <p className="mt-1 text-xs text-nuesa-muted leading-snug">{stat.sub}</p>
                  </div>
                </StaggerItem>
              ))}
            </StaggerGroup>
          </div>
        </div>
      </section>

      {/* How Participation Works — Asymmetric 12-col editorial bento grid */}
      <section className="py-20 sm:py-24 border-b border-nuesa-border bg-editorial-soft">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <RevealSection className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div className="max-w-2xl">
              <p className="text-xs font-mono uppercase tracking-[0.12em] text-nuesa-orange font-semibold">
                Electoral Lifecycle
              </p>
              <h2 className="mt-2 text-3xl sm:text-4xl font-bold tracking-[-0.025em] text-nuesa-charcoal">
                How Participation Works
              </h2>
              <p className="mt-3 text-sm sm:text-base text-nuesa-muted leading-relaxed">
                Every step enforces official register verification, trusted server-side deadlines,
                and strict separation between your student identity and your ballot selections.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate({ page: 'guidelines' })}
              className="group inline-flex items-center gap-1.5 text-sm font-semibold text-nuesa-charcoal hover:text-nuesa-orange transition-colors cursor-pointer whitespace-nowrap min-h-[44px]"
            >
              Read electoral guidelines
              <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
            </button>
          </RevealSection>

          <StaggerGroup className="mt-12 grid grid-cols-1 md:grid-cols-12 gap-5">
            <StaggerItem className="md:col-span-7">
              <div className="editorial-card editorial-card-interactive p-7 sm:p-8 h-full flex flex-col justify-between bg-gradient-to-br from-white via-white to-nuesa-orange-tint/45">
                <div>
                  <span className="font-mono text-xs font-semibold tracking-wider text-nuesa-orange tabular-nums">
                    01 / OPEN ACCESS
                  </span>
                  <h3 className="mt-3 text-xl sm:text-2xl font-bold tracking-[-0.02em] text-nuesa-charcoal">
                    Review Cleared Candidates
                  </h3>
                  <p className="mt-2.5 text-sm sm:text-base text-nuesa-muted leading-relaxed max-w-lg">
                    Browse official photographs, biographies, leadership records, and full
                    manifestos without creating an account.
                  </p>
                </div>
                <div className="mt-6 pt-5 border-t border-nuesa-border/80 flex items-center justify-between">
                  <span className="text-xs text-nuesa-muted">No login required</span>
                  <button
                    type="button"
                    onClick={() => onNavigate({ page: 'candidates' })}
                    className="group inline-flex items-center gap-1 text-xs font-semibold text-nuesa-orange cursor-pointer"
                  >
                    Open directory
                    <ArrowRight className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
                  </button>
                </div>
              </div>
            </StaggerItem>

            <StaggerItem className="md:col-span-5">
              <div className="editorial-card editorial-card-interactive p-7 sm:p-8 h-full flex flex-col justify-between">
                <div>
                  <span className="font-mono text-xs font-semibold tracking-wider text-nuesa-orange tabular-nums">
                    02 / VERIFICATION
                  </span>
                  <h3 className="mt-3 text-xl font-bold tracking-[-0.02em] text-nuesa-charcoal">
                    Register Student Account
                  </h3>
                  <p className="mt-2.5 text-sm text-nuesa-muted leading-relaxed">
                    Register with your official matriculation number, any valid email address, and a
                    secure password for smart register matching against the faculty roll.
                  </p>
                </div>
                <p className="mt-6 pt-5 border-t border-nuesa-border/80 text-xs text-nuesa-muted">
                  Official register required
                </p>
              </div>
            </StaggerItem>

            <StaggerItem className="md:col-span-5">
              <div className="editorial-card editorial-card-interactive p-7 sm:p-8 h-full flex flex-col justify-between">
                <div>
                  <span className="font-mono text-xs font-semibold tracking-wider text-nuesa-orange tabular-nums">
                    03 / SCREENING
                  </span>
                  <h3 className="mt-3 text-xl font-bold tracking-[-0.02em] text-nuesa-charcoal">
                    Committee Approval
                  </h3>
                  <p className="mt-2.5 text-sm text-nuesa-muted leading-relaxed">
                    An authorized Electoral Committee officer reviews and approves your account
                    against the official faculty register before voting access is unlocked.
                  </p>
                </div>
                <p className="mt-6 pt-5 border-t border-nuesa-border/80 text-xs text-nuesa-muted">
                  Audited officer sign-off
                </p>
              </div>
            </StaggerItem>

            <StaggerItem className="md:col-span-7">
              <div className="editorial-card editorial-card-interactive p-7 sm:p-8 h-full flex flex-col justify-between bg-gradient-to-br from-white via-white to-nuesa-green-tint/55">
                <div>
                  <span className="font-mono text-xs font-semibold tracking-wider text-nuesa-green tabular-nums">
                    04 / SECRET BALLOT
                  </span>
                  <h3 className="mt-3 text-xl sm:text-2xl font-bold tracking-[-0.02em] text-nuesa-charcoal">
                    Cast Anonymous Ballot
                  </h3>
                  <p className="mt-2.5 text-sm sm:text-base text-nuesa-muted leading-relaxed max-w-lg">
                    Sign in on voting day with your password or OTP, review all selections on one
                    screen, submit once inside an atomic database transaction, and receive a
                    non-revealing verification receipt.
                  </p>
                </div>
                <div className="mt-6 pt-5 border-t border-nuesa-border/80 flex items-center justify-between">
                  <span className="text-xs text-nuesa-muted">
                    Identity separated from ballot selections
                  </span>
                </div>
              </div>
            </StaggerItem>
          </StaggerGroup>
        </div>
      </section>

      {/* Official Election Schedule */}
      {active && (
        <section className="py-20 sm:py-24 border-b border-nuesa-border bg-white">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
            <RevealSection className="lg:col-span-5 space-y-4">
              <p className="text-xs font-mono uppercase tracking-[0.12em] text-nuesa-orange font-semibold">
                Timeline
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-[-0.02em] text-nuesa-charcoal">
                Official Election Schedule
              </h2>
              <p className="text-sm text-nuesa-muted leading-relaxed">
                All nomination, screening, accreditation, and electronic voting windows follow
                authoritative server time.
              </p>
              <p className="text-xs text-nuesa-muted font-mono tabular-nums">
                Trusted server time: {formatDateTime(overview.serverTimeIso)}
              </p>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'election-info' })}
                  className="group inline-flex items-center gap-1 text-sm font-semibold text-nuesa-orange hover:text-nuesa-orange-hover cursor-pointer whitespace-nowrap min-h-[44px]"
                >
                  Full election details
                  <ArrowUpRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </button>
              </div>
            </RevealSection>

            <RevealSection delay={0.08} className="lg:col-span-7">
              <div className="editorial-card px-6 sm:px-8 py-2">
                <dl className="divide-y divide-nuesa-border">
                  {[
                    [
                      'Candidate Nominations',
                      `${formatShortDate(active.candidateRegOpensAt)} — ${formatShortDate(active.candidateRegClosesAt)}`,
                    ],
                    [
                      'Screening & Approval Deadline',
                      formatShortDate(active.candidateApprovalDeadlineAt),
                    ],
                    [
                      'Voter Accreditation Window',
                      `${formatShortDate(active.accreditationOpensAt)} — ${formatShortDate(active.accreditationClosesAt)}`,
                    ],
                    [
                      'Electronic Voting Window',
                      `${formatShortDate(active.votingOpensAt)} — ${formatShortDate(active.votingClosesAt)}`,
                    ],
                  ].map(([label, range]) => (
                    <div
                      key={label}
                      className="py-4 sm:py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5"
                    >
                      <dt className="text-sm font-medium text-nuesa-charcoal">{label}</dt>
                      <dd className="text-xs sm:text-sm font-mono text-nuesa-muted tabular-nums">
                        {range}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </RevealSection>
          </div>
        </section>
      )}

      {/* Featured Approved Candidates */}
      {featuredCandidates.length > 0 && (
        <section className="py-20 sm:py-24 border-b border-nuesa-border bg-editorial-soft">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <RevealSection className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <p className="text-xs font-mono uppercase tracking-[0.12em] text-nuesa-orange font-semibold">
                  Public Manifestos
                </p>
                <h2 className="mt-1.5 text-3xl sm:text-4xl font-bold tracking-[-0.025em] text-nuesa-charcoal">
                  Approved Candidates Spotlight
                </h2>
                <p className="mt-2 text-sm text-nuesa-muted">
                  Only committee-cleared and published profiles appear below. No login required.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate({ page: 'candidates' })}
                className="group inline-flex items-center gap-1.5 text-sm font-semibold text-nuesa-orange hover:text-nuesa-orange-hover cursor-pointer whitespace-nowrap min-h-[44px]"
              >
                View all {overview.summary.approvedCandidatesCount} candidates
                <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
              </button>
            </RevealSection>

            <StaggerGroup className="mt-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {featuredCandidates.slice(0, 4).map((cand) => (
                <StaggerItem key={cand.id}>
                  <article
                    onClick={() => onNavigate({ page: 'candidate-detail', candidateId: cand.id })}
                    className="group editorial-card editorial-card-interactive overflow-hidden cursor-pointer flex flex-col h-full"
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
                      <p className="text-xs text-[#C85A17] font-semibold">{cand.positionTitle}</p>
                      <h3 className="mt-1 text-base font-bold text-nuesa-charcoal group-hover:text-nuesa-orange transition-colors">
                        {cand.displayName}
                      </h3>
                      <p className="mt-1 text-xs text-nuesa-muted">
                        {cand.departmentName}
                        {cand.academicLevel ? ` · ${cand.academicLevel}L` : ''}
                      </p>
                      <p className="mt-3 text-xs text-nuesa-muted leading-relaxed line-clamp-3 flex-1">
                        {cand.manifestoIntro}
                      </p>
                      <span className="mt-4 pt-3 border-t border-nuesa-border/70 inline-flex items-center gap-1 text-xs font-semibold text-nuesa-charcoal group-hover:text-nuesa-orange transition-colors">
                        View Full Manifesto
                        <ArrowRight className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
                      </span>
                    </div>
                  </article>
                </StaggerItem>
              ))}
            </StaggerGroup>
          </div>
        </section>
      )}

      {/* Latest Announcements */}
      <section className="py-20 sm:py-24 bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <RevealSection className="flex items-end justify-between gap-4">
            <div>
              <p className="text-xs font-mono uppercase tracking-[0.12em] text-nuesa-muted font-semibold">
                Bulletins
              </p>
              <h2 className="mt-1.5 text-2xl sm:text-3xl font-bold tracking-[-0.025em] text-nuesa-charcoal">
                Latest Official Announcements
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate({ page: 'announcements' })}
              className="group inline-flex items-center gap-1 text-sm font-semibold text-nuesa-orange hover:text-nuesa-orange-hover cursor-pointer whitespace-nowrap min-h-[44px]"
            >
              All notices
              <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
            </button>
          </RevealSection>

          <StaggerGroup className="mt-8 divide-y divide-nuesa-border border-y border-nuesa-border">
            {overview.announcements.slice(0, 3).map((ann) => (
              <StaggerItem key={ann.id} y={12}>
                <div className="py-6 grid grid-cols-1 md:grid-cols-12 gap-3 sm:gap-6">
                  <div className="md:col-span-3 text-xs text-nuesa-muted font-mono tabular-nums pt-0.5">
                    {formatShortDate(ann.publishedAt)} ·{' '}
                    <span className="font-sans font-semibold text-[#C85A17]">{ann.category}</span>
                  </div>
                  <div className="md:col-span-9">
                    <h3 className="text-base sm:text-lg font-semibold text-nuesa-charcoal">
                      {ann.title}
                    </h3>
                    <p className="mt-1.5 text-sm text-nuesa-muted leading-relaxed max-w-prose">
                      {ann.body}
                    </p>
                  </div>
                </div>
              </StaggerItem>
            ))}
          </StaggerGroup>
        </div>
      </section>
    </div>
  );
}

export function AboutPage({ onNavigate }: { onNavigate: (next: AppRoute) => void }) {
  return (
    <div>
      <header className="bg-editorial-header border-b border-nuesa-border">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16">
          <HeroEntrance delay={0} y={10}>
            <p className="text-xs text-nuesa-muted">About DEPT-VOTE · Institutional Overview</p>
          </HeroEntrance>
          <HeroEntrance delay={0.06} y={16}>
            <h1 className="mt-2 text-3xl sm:text-5xl font-bold tracking-[-0.03em] text-nuesa-charcoal leading-[1.08]">
              Built for Credible, Auditable Faculty Elections
            </h1>
          </HeroEntrance>
          <HeroEntrance delay={0.12} y={14}>
            <p className="mt-4 text-base sm:text-lg text-nuesa-muted leading-relaxed max-w-prose">
              DEPT-VOTE is the official electronic student election management platform for the
              Faculty of Engineering under the Nigerian Universities Engineering Students
              Association (NUESA). It supports 500–1,000+ eligible undergraduate voters across
              multiple academic departments and multiple election cycles over time.
            </p>
          </HeroEntrance>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-10">
        <StaggerGroup className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[
            {
              num: '01.',
              title: 'Official Register Integrity',
              body: 'Only students appearing on the verified register imported by the Election Committee can accredit or nominate. Arbitrary self-registration is strictly blocked.',
            },
            {
              num: '02.',
              title: 'Separated Ballot Storage',
              body: 'Voter identities, student accounts, and committee approval records reside in a separate domain from anonymous ballot records. No matriculation number is stored with vote choices.',
            },
            {
              num: '03.',
              title: 'Automatic Constitutional Ballots',
              body: 'Positions with zero approved candidates are omitted; single-candidate positions use YES/NO voting (where a tie does not elect); multi-candidate races allow one selection.',
            },
            {
              num: '04.',
              title: 'Honest Security Disclosure',
              body: 'While relational separation prevents ordinary queries and staff from linking voters to choices, DEPT-VOTE does not claim mathematical anonymity or tamper-proof immunity without an independent external cryptographic audit.',
            },
          ].map((item) => (
            <StaggerItem key={item.title}>
              <div className="editorial-card p-6 sm:p-7 h-full">
                <p className="font-mono text-xs font-semibold text-nuesa-orange tabular-nums">
                  {item.num}
                </p>
                <h2 className="mt-2.5 text-base sm:text-lg font-semibold text-nuesa-charcoal">
                  {item.title}
                </h2>
                <p className="mt-2 text-sm text-nuesa-muted leading-relaxed">{item.body}</p>
              </div>
            </StaggerItem>
          ))}
        </StaggerGroup>

        <RevealSection>
          <div className="rounded-[var(--radius-panel)] p-6 sm:p-8 bg-editorial-soft border border-nuesa-border space-y-3">
            <h2 className="text-base sm:text-lg font-semibold text-nuesa-charcoal">
              Data Protection (NDPA Compliance)
            </h2>
            <p className="text-sm text-nuesa-muted leading-relaxed max-w-prose">
              DEPT-VOTE does not collect or store facial images or biometric templates. Contact
              details are masked in administrative review tables, passwords and OTPs are stored
              strictly as salted cryptographic hashes, and ballots are detached from voter
              identities.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => onNavigate({ page: 'guidelines' })}
                className="group inline-flex items-center gap-1.5 text-sm font-semibold text-nuesa-orange hover:text-nuesa-orange-hover cursor-pointer min-h-[44px]"
              >
                Read full election guidelines
                <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
              </button>
            </div>
          </div>
        </RevealSection>
      </div>
    </div>
  );
}

export function ElectionInfoPage({
  overview,
  sessionUser,
  onNavigate,
}: {
  overview: PublicOverviewData;
  sessionUser?: AuthSessionUser | null;
  onNavigate: (next: AppRoute) => void;
}) {
  const active = overview.activeElection;
  if (!active) return null;
  const portalTarget = portalTargetFor(sessionUser);

  return (
    <div>
      <header className="bg-editorial-header border-b border-nuesa-border">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16">
          <HeroEntrance delay={0} y={10}>
            <div className="text-xs text-nuesa-muted flex flex-wrap items-center gap-2">
              <span className="font-mono tabular-nums">{active.academicSession} Session</span>
              <span aria-hidden="true">·</span>
              <StatusText tone="success" label={ELECTION_STATUS_LABELS[active.status]} />
              <span aria-hidden="true">·</span>
              <span>
                Candidate list: {active.candidateListLocked ? 'Locked' : 'Open for review'}
              </span>
            </div>
          </HeroEntrance>
          <HeroEntrance delay={0.06} y={16}>
            <h1 className="mt-2 text-3xl sm:text-5xl font-bold tracking-[-0.03em] text-nuesa-charcoal leading-[1.08]">
              {active.title}
            </h1>
          </HeroEntrance>
          <HeroEntrance delay={0.12} y={14}>
            <p className="mt-3 text-base text-nuesa-muted leading-relaxed max-w-prose">
              {active.description}
            </p>
          </HeroEntrance>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-12">
        {active.status === 'voting_open' ? (
          <div className="rounded-2xl bg-[#242424] text-white p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-2 max-w-2xl">
              <p className="text-xs font-bold uppercase tracking-wider text-[#6EE787]">
                Live Election Status · {active.academicSession}
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                VOTING HAS COMMENCED!
              </h2>
              <p className="text-sm sm:text-base text-white/85 leading-relaxed">
                The NUESA Faculty Election is now open. Eligible students can proceed to cast their
                votes.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate({ page: 'voting' })}
              className="inline-flex items-center justify-center gap-2 px-7 min-h-[52px] text-sm font-bold uppercase tracking-wide text-white bg-[#25A937] hover:bg-[#1E822C] rounded-xl transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              ENTER VOTING PORTAL
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="rounded-2xl bg-nuesa-surface border border-nuesa-border p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-medium text-nuesa-muted">Current Election Status</p>
              <h2 className="text-xl font-bold text-nuesa-charcoal">
                VOTING IS CURRENTLY CLOSED
              </h2>
              <p className="text-sm text-nuesa-muted">
                {active.status === 'voting_closed' ||
                active.status === 'results_under_review' ||
                active.status === 'results_verified' ||
                active.status === 'published'
                  ? 'Voting is closed for this election. Submitted votes are preserved safely.'
                  : 'Voting has not yet opened. Check back once the Electoral Committee opens the voting window.'}
              </p>
            </div>
          </div>
        )}

        <RevealSection className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <RegistrationCountdown
            kind="registration"
            opensAtIso={active.accreditationOpensAt || active.candidateRegOpensAt}
            closesAtIso={active.accreditationClosesAt || active.candidateRegClosesAt}
            serverTimeIso={overview.serverTimeIso}
            label="Student & Candidate Registration Deadline"
            variant="card"
            ctaLabel={sessionUser ? 'Open My Portal' : undefined}
            onActionClick={() => onNavigate(portalTarget)}
          />
          <RegistrationCountdown
            kind="voting"
            opensAtIso={active.votingOpensAt}
            closesAtIso={active.votingClosesAt}
            serverTimeIso={overview.serverTimeIso}
            label="Electronic Voting Window"
            variant="card"
            ctaLabel={
              active.status === 'voting_open'
                ? 'ENTER VOTING PORTAL'
                : sessionUser
                  ? 'Open My Portal'
                  : 'Voter Login'
            }
            onActionClick={() =>
              onNavigate(active.status === 'voting_open' ? { page: 'voting' } : portalTarget)
            }
          />
        </RevealSection>

        <RevealSection as="section">
          <h2 className="text-xl sm:text-2xl font-bold text-nuesa-charcoal flex items-center gap-2">
            <Calendar className="w-5 h-5 text-nuesa-orange" />
            Key Dates (Trusted Server Time)
          </h2>
          <div className="mt-4 overflow-x-auto editorial-card">
            <table className="w-full text-sm text-left">
              <thead className="bg-nuesa-cream border-b border-nuesa-border text-xs text-nuesa-muted">
                <tr>
                  <th className="py-3.5 px-5 font-semibold">Milestone</th>
                  <th className="py-3.5 px-5 font-semibold">Opens</th>
                  <th className="py-3.5 px-5 font-semibold">Closes / Deadline</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nuesa-border font-mono text-xs tabular-nums">
                <tr>
                  <td className="py-4 px-5 font-sans text-sm font-medium text-nuesa-charcoal">
                    Candidate Registration
                  </td>
                  <td className="py-4 px-5 text-nuesa-muted">
                    {formatDateTime(active.candidateRegOpensAt)}
                  </td>
                  <td className="py-4 px-5 text-nuesa-muted">
                    {formatDateTime(active.candidateRegClosesAt)}
                  </td>
                </tr>
                <tr>
                  <td className="py-4 px-5 font-sans text-sm font-medium text-nuesa-charcoal">
                    Candidate Approval Deadline
                  </td>
                  <td className="py-4 px-5 text-nuesa-muted">—</td>
                  <td className="py-4 px-5 text-nuesa-muted">
                    {formatDateTime(active.candidateApprovalDeadlineAt)}
                  </td>
                </tr>
                <tr>
                  <td className="py-4 px-5 font-sans text-sm font-medium text-nuesa-charcoal">
                    Voter Accreditation
                  </td>
                  <td className="py-4 px-5 text-nuesa-muted">
                    {formatDateTime(active.accreditationOpensAt)}
                  </td>
                  <td className="py-4 px-5 text-nuesa-muted">
                    {formatDateTime(active.accreditationClosesAt)}
                  </td>
                </tr>
                <tr>
                  <td className="py-4 px-5 font-sans text-sm font-medium text-nuesa-charcoal">
                    Electronic Voting
                  </td>
                  <td className="py-4 px-5 text-nuesa-muted">
                    {formatDateTime(active.votingOpensAt)}
                  </td>
                  <td className="py-4 px-5 text-nuesa-muted">
                    {formatDateTime(active.votingClosesAt)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </RevealSection>

        <RevealSection as="section">
          <h2 className="text-xl sm:text-2xl font-bold text-nuesa-charcoal">
            Configured Electoral Positions & Ballot Modes
          </h2>
          <p className="mt-1 text-sm text-nuesa-muted">
            Abstention option for this election:{' '}
            <strong className="text-nuesa-charcoal">
              {active.settings.allowAbstention ? 'Enabled (counted separately)' : 'Disabled'}
            </strong>
          </p>
          <div className="mt-4 overflow-x-auto editorial-card">
            <table className="w-full text-sm text-left">
              <thead className="bg-nuesa-cream border-b border-nuesa-border text-xs text-nuesa-muted">
                <tr>
                  <th className="py-3.5 px-5 font-semibold">Position</th>
                  <th className="py-3.5 px-5 font-semibold">Min Level</th>
                  <th className="py-3.5 px-5 font-semibold text-right">Approved</th>
                  <th className="py-3.5 px-5 font-semibold">Automatic Ballot Type</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nuesa-border">
                {overview.positions.map((pos) => (
                  <tr key={pos.id} className="hover:bg-nuesa-cream/60 transition-colors">
                    <td className="py-3.5 px-5 font-medium text-nuesa-charcoal">{pos.title}</td>
                    <td className="py-3.5 px-5 font-mono text-xs text-nuesa-muted tabular-nums">
                      {pos.minLevel}L
                    </td>
                    <td className="py-3.5 px-5 font-mono text-xs text-right tabular-nums">
                      {pos.approvedCandidateCount ?? 0}
                    </td>
                    <td className="py-3.5 px-5 text-xs">
                      {pos.ballotMode === 'contested' && (
                        <StatusText tone="success" label="Contested (Single choice)" />
                      )}
                      {pos.ballotMode === 'uncontested' && (
                        <StatusText tone="accent" label="Uncontested (YES / NO)" />
                      )}
                      {pos.ballotMode === 'omitted' && (
                        <StatusText tone="neutral" label="Omitted (0 candidates)" />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </RevealSection>

        <RevealSection as="section">
          <div className="rounded-[var(--radius-panel)] p-6 sm:p-8 bg-editorial-soft border border-nuesa-border">
            <h2 className="text-lg font-semibold text-nuesa-charcoal">Voter Eligibility Rules</h2>
            <p className="mt-2 text-sm text-nuesa-muted leading-relaxed max-w-prose">
              {active.eligibilityRules}
            </p>
          </div>
        </RevealSection>
      </div>
    </div>
  );
}

export function FacultyPage({
  overview,
  onNavigate,
}: {
  overview: PublicOverviewData;
  onNavigate: (next: AppRoute) => void;
}) {
  return (
    <div>
      <header className="bg-editorial-header border-b border-nuesa-border">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16">
          <HeroEntrance delay={0} y={14}>
            <div className="flex items-center gap-4">
              <NuesaLogo size={58} />
              <div>
                <p className="text-xs text-nuesa-muted">
                  Faculty Code: {overview.faculty.code} · Multi-Faculty Architecture Ready
                </p>
                <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-[-0.025em] text-nuesa-charcoal">
                  {overview.faculty.name}
                </h1>
              </div>
            </div>
          </HeroEntrance>
          <HeroEntrance delay={0.1} y={14}>
            <p className="mt-6 text-base text-nuesa-muted leading-relaxed max-w-prose">
              {overview.faculty.description}
            </p>
          </HeroEntrance>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-8">
        <RevealSection>
          <dl className="editorial-card divide-y divide-nuesa-border px-6 sm:px-8">
            <div className="py-4 flex flex-col sm:flex-row sm:justify-between gap-1 sm:gap-4">
              <dt className="text-sm text-nuesa-muted">Official Association Tagline</dt>
              <dd className="text-sm font-medium text-nuesa-charcoal">
                {overview.faculty.tagline}
              </dd>
            </div>
            <div className="py-4 flex flex-col sm:flex-row sm:justify-between gap-1 sm:gap-4">
              <dt className="text-sm text-nuesa-muted">Dean of Faculty</dt>
              <dd className="text-sm font-medium text-nuesa-charcoal">
                {overview.faculty.deanName}
              </dd>
            </div>
            <div className="py-4 flex flex-col sm:flex-row sm:justify-between gap-1 sm:gap-4">
              <dt className="text-sm text-nuesa-muted">Accredited Departments</dt>
              <dd className="text-sm font-mono font-medium text-nuesa-charcoal tabular-nums">
                {overview.departments.length}
              </dd>
            </div>
            <div className="py-4 flex flex-col sm:flex-row sm:justify-between gap-1 sm:gap-4">
              <dt className="text-sm text-nuesa-muted">Academic Levels Supported</dt>
              <dd className="text-sm font-mono font-medium text-nuesa-charcoal tabular-nums">
                100L · 200L · 300L · 400L · 500L
              </dd>
            </div>
          </dl>
        </RevealSection>

        <button
          type="button"
          onClick={() => onNavigate({ page: 'departments' })}
          className="group inline-flex items-center gap-2 px-6 min-h-[46px] text-sm font-semibold text-white bg-nuesa-orange hover:bg-nuesa-orange-hover active:scale-[0.98] rounded-[var(--radius-control)] transition-[background-color,transform] duration-150 cursor-pointer"
        >
          View Participating Departments
          <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
        </button>
      </div>
    </div>
  );
}

export function DepartmentsPage({ overview }: { overview: PublicOverviewData }) {
  return (
    <div>
      <header className="bg-editorial-header border-b border-nuesa-border">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16">
          <HeroEntrance delay={0} y={10}>
            <p className="text-xs text-nuesa-muted">{overview.faculty.name}</p>
          </HeroEntrance>
          <HeroEntrance delay={0.06} y={16}>
            <h1 className="mt-1.5 text-3xl sm:text-5xl font-bold tracking-[-0.03em] text-nuesa-charcoal">
              Participating Departments
            </h1>
          </HeroEntrance>
          <HeroEntrance delay={0.12} y={14}>
            <p className="mt-3 text-sm sm:text-base text-nuesa-muted max-w-2xl leading-relaxed">
              Each student record belongs to a single department and faculty, allowing
              department-scoped accreditation, officer administration, and turnout reporting.
            </p>
          </HeroEntrance>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
        <StaggerGroup className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {overview.departments.map((dept) => (
            <StaggerItem key={dept.id}>
              <div className="editorial-card editorial-card-interactive p-6 sm:p-7 h-full flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="font-mono text-xs font-semibold text-nuesa-orange tracking-wider">
                      {dept.code}
                    </span>
                    <span className="font-mono text-xs text-nuesa-muted tabular-nums">
                      {dept.studentCount ?? 0} registered voters
                    </span>
                  </div>
                  <h2 className="mt-2.5 text-lg sm:text-xl font-bold text-nuesa-charcoal">
                    {dept.name}
                  </h2>
                  <p className="mt-1 text-sm text-nuesa-muted">
                    Head of Department: {dept.hodName}
                  </p>
                </div>
                <p className="mt-5 pt-4 border-t border-nuesa-border/80 text-xs text-[#1E822C] font-medium flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Active in {overview.activeElection?.academicSession ?? '2025/2026'} General
                  Election
                </p>
              </div>
            </StaggerItem>
          ))}
        </StaggerGroup>
      </div>
    </div>
  );
}

export function GuidelinesPage({ overview }: { overview: PublicOverviewData }) {
  const paragraphs = (overview.activeElection?.guidelines ?? '').split('\n\n').filter(Boolean);
  return (
    <div>
      <header className="bg-editorial-header border-b border-nuesa-border">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16">
          <HeroEntrance delay={0} y={10}>
            <p className="text-xs text-nuesa-muted">
              Independent Electoral Committee · Official Rules
            </p>
          </HeroEntrance>
          <HeroEntrance delay={0.06} y={16}>
            <h1 className="mt-1.5 text-3xl sm:text-5xl font-bold tracking-[-0.03em] text-nuesa-charcoal">
              Election Guidelines
            </h1>
          </HeroEntrance>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-10">
        <StaggerGroup className="editorial-card divide-y divide-nuesa-border px-6 sm:px-8">
          {paragraphs.map((p, idx) => (
            <StaggerItem key={idx} y={10}>
              <div className="py-5 flex items-start gap-4">
                <span className="font-mono text-xs font-semibold text-nuesa-orange tabular-nums pt-1 shrink-0">
                  {String(idx + 1).padStart(2, '0')}.
                </span>
                <p className="text-sm sm:text-base text-nuesa-charcoal leading-relaxed max-w-prose">
                  {p}
                </p>
              </div>
            </StaggerItem>
          ))}
        </StaggerGroup>

        <RevealSection>
          <div className="rounded-[var(--radius-panel)] p-6 sm:p-8 bg-editorial-soft border border-nuesa-border space-y-2.5">
            <h2 className="text-base sm:text-lg font-semibold text-nuesa-charcoal flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-nuesa-green" />
              Accessibility & Manual Identity Recovery
            </h2>
            <p className="text-sm text-nuesa-muted leading-relaxed max-w-prose">
              Students experiencing camera faults, assistive technology needs, or lost/replaced
              mobile phones may visit the Faculty Electoral Help Desk with a valid physical
              university ID card. Authorized Technical Officers can approve an audited manual
              verification or device recovery override.
            </p>
          </div>
        </RevealSection>
      </div>
    </div>
  );
}

export function AnnouncementsPage({ overview }: { overview: PublicOverviewData }) {
  const categories = ['All', ...Array.from(new Set(overview.announcements.map((a) => a.category)))];
  const [selected, setSelected] = useState('All');
  const filtered =
    selected === 'All'
      ? overview.announcements
      : overview.announcements.filter((a) => a.category === selected);

  return (
    <div>
      <header className="bg-editorial-header border-b border-nuesa-border">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16">
          <HeroEntrance delay={0} y={14}>
            <h1 className="text-3xl sm:text-5xl font-bold tracking-[-0.03em] text-nuesa-charcoal">
              Official Announcements
            </h1>
            <p className="mt-3 text-sm sm:text-base text-nuesa-muted">
              Verified bulletins published by the NUESA Independent Electoral Committee.
            </p>
          </HeroEntrance>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
        {/* Interactive segmented filter tabs with spring layoutId indicator */}
        <div className="flex flex-wrap gap-1 p-1 bg-nuesa-surface border border-nuesa-border rounded-xl w-fit">
          {categories.map((cat) => {
            const active = selected === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelected(cat)}
                className={`relative px-3.5 min-h-[38px] text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  active ? 'text-nuesa-charcoal font-semibold' : 'text-nuesa-muted hover:text-nuesa-charcoal'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="announcement-category-tab"
                    transition={SPRING_SNAPPY}
                    className="absolute inset-0 bg-white rounded-lg shadow-xs border border-nuesa-border/60"
                  />
                )}
                <span className="relative z-10">{cat}</span>
              </button>
            );
          })}
        </div>

        <StaggerGroup key={selected} className="space-y-5">
          {filtered.map((ann) => (
            <StaggerItem key={ann.id} y={12}>
              <article className="editorial-card p-6 sm:p-7">
                <div className="text-xs text-nuesa-muted flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[#C85A17]">{ann.category}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{formatDateTime(ann.publishedAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{ann.authorLabel}</span>
                </div>
                <h2 className="mt-2.5 text-xl font-bold tracking-[-0.015em] text-nuesa-charcoal">
                  {ann.title}
                </h2>
                <p className="mt-3 text-sm text-nuesa-muted leading-relaxed max-w-prose">
                  {ann.body}
                </p>
              </article>
            </StaggerItem>
          ))}
        </StaggerGroup>
      </div>
    </div>
  );
}

export function ContactPage() {
  const [submitted, setSubmitted] = useState(false);
  const [name, setName] = useState('');
  const [matric, setMatric] = useState('');
  const [topic, setTopic] = useState('Register / Matriculation Missing');
  const [message, setMessage] = useState('');

  return (
    <div>
      <header className="bg-editorial-header border-b border-nuesa-border">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16">
          <HeroEntrance delay={0} y={14}>
            <p className="text-xs text-nuesa-muted">Independent Electoral Committee · Support</p>
            <h1 className="mt-1.5 text-3xl sm:text-5xl font-bold tracking-[-0.03em] text-nuesa-charcoal">
              Contact & Help Desk
            </h1>
            <p className="mt-3 text-sm sm:text-base text-nuesa-muted leading-relaxed max-w-2xl">
              Reach the Independent Electoral Committee for register discrepancies, student account
              approval inquiries, OTP delivery support, or candidate screening assistance.
            </p>
          </HeroEntrance>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-14 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12">
        <RevealSection className="lg:col-span-5 space-y-5">
          <div className="editorial-card p-6 sm:p-7 space-y-5 text-sm text-nuesa-charcoal">
            <div className="flex items-start gap-3.5">
              <div className="h-9 w-9 rounded-lg bg-nuesa-orange-tint flex items-center justify-center shrink-0">
                <MapPin className="w-4 h-4 text-nuesa-orange" />
              </div>
              <div>
                <p className="font-semibold">Electoral Secretariat</p>
                <p className="text-nuesa-muted mt-0.5">
                  Room 204, NUESA Complex, Faculty of Engineering
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3.5 pt-4 border-t border-nuesa-border">
              <div className="h-9 w-9 rounded-lg bg-nuesa-orange-tint flex items-center justify-center shrink-0">
                <Mail className="w-4 h-4 text-nuesa-orange" />
              </div>
              <div>
                <p className="font-semibold">Official Support Email</p>
                <p className="font-mono text-xs text-nuesa-muted mt-0.5">
                  elections@nuesa-faculty.edu.ng
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3.5 pt-4 border-t border-nuesa-border">
              <div className="h-9 w-9 rounded-lg bg-nuesa-green-tint flex items-center justify-center shrink-0">
                <Phone className="w-4 h-4 text-nuesa-green" />
              </div>
              <div>
                <p className="font-semibold">Voting-Day Technical Desk</p>
                <p className="font-mono text-xs text-nuesa-muted mt-0.5">
                  08:00 – 17:00 WAT (Mon–Sat)
                </p>
              </div>
            </div>
          </div>
        </RevealSection>

        <RevealSection delay={0.08} className="lg:col-span-7">
          <div className="editorial-card p-6 sm:p-8">
            <h2 className="text-lg sm:text-xl font-bold text-nuesa-charcoal">
              Submit a Support Inquiry
            </h2>
            {submitted ? (
              <div className="mt-6 p-5 bg-nuesa-green-tint/70 border border-nuesa-green/40 rounded-xl space-y-2">
                <p className="text-sm font-semibold text-[#1E822C]">Inquiry Logged</p>
                <p className="text-sm text-nuesa-muted">
                  Thank you, {name}. Bring your physical university ID card if your request involves
                  an official student register correction or account restoration.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSubmitted(false);
                    setMessage('');
                  }}
                  className="text-xs font-semibold text-nuesa-charcoal underline cursor-pointer pt-1"
                >
                  Send another inquiry
                </button>
              </div>
            ) : (
              <form
                className="mt-5 space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  setSubmitted(true);
                }}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-nuesa-charcoal mb-1.5">
                      Full Name
                    </label>
                    <input
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Zainab Lawal"
                      className="w-full px-3.5 min-h-[44px] text-sm border border-nuesa-border rounded-[var(--radius-control)] focus:border-nuesa-orange transition-colors"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-nuesa-charcoal mb-1.5">
                      Matriculation Number
                    </label>
                    <input
                      required
                      value={matric}
                      onChange={(e) => setMatric(e.target.value)}
                      placeholder="ENG/CIE/2023/009"
                      className="w-full px-3.5 min-h-[44px] text-sm font-mono border border-nuesa-border rounded-[var(--radius-control)] focus:border-nuesa-orange transition-colors"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-nuesa-charcoal mb-1.5">
                    Issue Category
                  </label>
                  <select
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    className="w-full px-3.5 min-h-[44px] text-sm border border-nuesa-border rounded-[var(--radius-control)] bg-white focus:border-nuesa-orange transition-colors"
                  >
                    <option>Register / Matriculation Missing</option>
                    <option>Student Account Approval Status</option>
                    <option>OTP / Password Recovery Assistance</option>
                    <option>Official Record Correction Inquiry</option>
                    <option>Candidate Nomination Inquiry</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-nuesa-charcoal mb-1.5">
                    Details
                  </label>
                  <textarea
                    required
                    rows={4}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Describe your issue concisely (never share your password or OTP code)."
                    className="w-full px-3.5 py-2.5 text-sm border border-nuesa-border rounded-[var(--radius-control)] focus:border-nuesa-orange transition-colors"
                  />
                </div>
                <button
                  type="submit"
                  className="px-6 min-h-[46px] text-sm font-semibold text-white bg-nuesa-orange hover:bg-nuesa-orange-hover active:scale-[0.98] rounded-[var(--radius-control)] transition-[background-color,transform] duration-150 cursor-pointer"
                >
                  Submit Support Request
                </button>
              </form>
            )}
          </div>
        </RevealSection>
      </div>
    </div>
  );
}
