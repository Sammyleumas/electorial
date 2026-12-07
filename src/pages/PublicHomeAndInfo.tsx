import { ArrowRight, Calendar, CheckCircle2, Lock, Mail, MapPin, Phone, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { CandidatePortrait, NuesaLogo, StatusText } from '../components/Brand.tsx';
import { HeroCarousel } from '../components/HeroCarousel.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { RegistrationCountdown } from '../components/RegistrationCountdown.tsx';
import { formatDateTime, formatShortDate } from '../lib/api.ts';
import {
  ELECTION_STATUS_LABELS,
  type Announcement,
  type Department,
  type Election,
  type Faculty,
  type Position,
  type PublicCandidateProfile,
} from '../shared/types.ts';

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
}

export function HomePage({
  overview,
  featuredCandidates,
  onNavigate,
}: {
  overview: PublicOverviewData;
  featuredCandidates: PublicCandidateProfile[];
  onNavigate: (next: AppRoute) => void;
}) {
  const active = overview.activeElection;

  return (
    <div>
      {/* Hero Split — 2 columns with items-stretch */}
      <section className="border-b border-[#E5E5E2]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
              <div className="flex items-center gap-3 text-xs text-[#5C5C58]">
                <span className="font-semibold text-[#242424]">NUESA Faculty of Engineering</span>
                <span aria-hidden="true">·</span>
                <span>{active?.academicSession ?? '2025/2026'} Session</span>
                {active && (
                  <>
                    <span aria-hidden="true">·</span>
                    <StatusText
                      tone={active.status === 'voting_open' || active.status === 'accreditation_open' ? 'success' : 'accent'}
                      label={ELECTION_STATUS_LABELS[active.status]}
                    />
                  </>
                )}
              </div>

              <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-[#242424] leading-[1.12]">
                Transparent electronic elections for every engineering student.
              </h1>

              <p className="text-base sm:text-lg text-[#5C5C58] leading-relaxed max-w-xl">
                DEPT-VOTE manages candidate screening, official register verification, administrator-controlled student approval, anonymous balloting, and audited result publication across all six participating departments.
              </p>

              <p className="text-sm text-[#242424] font-medium">
                {overview.faculty.tagline}
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'candidates' })}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  Explore Candidates
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'login-student' })}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#242424] bg-white border border-[#242424] hover:bg-[#F7F7F5] rounded-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  Accredit or Vote
                </button>
              </div>
            </div>

            <div className="lg:col-span-6">
              <HeroCarousel
                facultyName={overview.faculty.name}
                tagline={overview.faculty.tagline}
              />
            </div>
          </div>

          {/* Live registration & voting countdowns */}
          {active && (
            <div className="mt-10 grid grid-cols-1 lg:grid-cols-2 gap-4">
              <RegistrationCountdown
                kind="registration"
                opensAtIso={active.accreditationOpensAt || active.candidateRegOpensAt}
                closesAtIso={active.accreditationClosesAt || active.candidateRegClosesAt}
                serverTimeIso={overview.serverTimeIso}
                label="Student & Candidate Registration Window"
                variant="card"
                onActionClick={() => onNavigate({ page: 'login-student' })}
              />
              <RegistrationCountdown
                kind="voting"
                opensAtIso={active.votingOpensAt}
                closesAtIso={active.votingClosesAt}
                serverTimeIso={overview.serverTimeIso}
                label="Electronic Voting Window"
                variant="card"
                ctaLabel={active.status === 'voting_open' ? 'Vote Now' : 'Go to Voter Portal'}
                onActionClick={() => onNavigate({ page: 'login-student' })}
              />
            </div>
          )}

          {/* Full-width 4-column summary strip directly below hero */}
          <div className="mt-10 pt-8 border-t border-[#E5E5E2] grid grid-cols-2 lg:grid-cols-4 gap-8">
            <div>
              <p className="text-xs text-[#5C5C58]">Registered Eligible Voters</p>
              <p className="mt-1 font-mono text-2xl sm:text-3xl font-semibold text-[#242424] tabular-nums">
                {overview.summary.eligibleStudentsCount}
              </p>
              <p className="mt-0.5 text-xs text-[#5C5C58]">Official faculty student register</p>
            </div>
            <div>
              <p className="text-xs text-[#5C5C58]">Participating Departments</p>
              <p className="mt-1 font-mono text-2xl sm:text-3xl font-semibold text-[#242424] tabular-nums">
                {overview.summary.participatingDepartmentsCount}
              </p>
              <p className="mt-0.5 text-xs text-[#5C5C58]">
                {overview.departments.map((d) => d.code).join(' · ')}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#5C5C58]">Approved Candidates</p>
              <p className="mt-1 font-mono text-2xl sm:text-3xl font-semibold text-[#242424] tabular-nums">
                {overview.summary.approvedCandidatesCount}
              </p>
              <p className="mt-0.5 text-xs text-[#5C5C58]">Cleared for public review</p>
            </div>
            <div>
              <p className="text-xs text-[#5C5C58]">Active Ballot Positions</p>
              <p className="mt-1 font-mono text-2xl sm:text-3xl font-semibold text-[#242424] tabular-nums">
                {overview.summary.positionsCount}
              </p>
              <p className="mt-0.5 text-xs text-[#5C5C58]">Contested & uncontested races</p>
            </div>
          </div>
        </div>
      </section>

      {/* How the Election Works */}
      <section className="py-16 border-b border-[#E5E5E2] bg-[#F7F7F5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <h2 className="text-2xl sm:text-3xl font-bold text-[#242424]">How Participation Works</h2>
            <p className="mt-2 text-sm sm:text-base text-[#5C5C58] leading-relaxed">
              Every step enforces official register verification, trusted server-side deadlines, and strict separation between your student identity and your ballot selections.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
            {[
              {
                num: '01.',
                title: 'Review Cleared Candidates',
                body: 'Browse official photographs, biographies, leadership records, and full manifestos without creating an account.',
              },
              {
                num: '02.',
                title: 'Register Student Account',
                body: 'Register with your official matriculation number, any valid email address, and a secure password for smart register matching.',
              },
              {
                num: '03.',
                title: 'Committee Approval',
                body: 'An authorized Electoral Committee officer reviews and approves your account against the official faculty register.',
              },
              {
                num: '04.',
                title: 'Cast Anonymous Ballot',
                body: 'Sign in on voting day with your password or OTP, review all selections on one screen, submit once, and receive a non-revealing verification receipt.',
              },
            ].map((step) => (
              <div key={step.num} className="bg-white border border-[#E5E5E2] rounded-lg p-6">
                <p className="font-mono text-sm font-semibold text-[#E7742B] tabular-nums">{step.num}</p>
                <h3 className="mt-3 text-base font-semibold text-[#242424]">{step.title}</h3>
                <p className="mt-2 text-sm text-[#5C5C58] leading-relaxed">{step.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Key Deadlines & Portal Entry */}
      {active && (
        <section className="py-16 border-b border-[#E5E5E2]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12">
            <div className="lg:col-span-7">
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-2xl font-bold text-[#242424]">Official Election Schedule</h2>
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'election-info' })}
                  className="text-sm font-medium text-[#E7742B] hover:underline cursor-pointer whitespace-nowrap"
                >
                  Full details
                </button>
              </div>
              <p className="mt-1 text-xs text-[#5C5C58] font-mono tabular-nums">
                Trusted server time: {formatDateTime(overview.serverTimeIso)}
              </p>

              <dl className="mt-6 divide-y divide-[#E5E5E2] border-y border-[#E5E5E2]">
                {[
                  ['Candidate Nominations', `${formatShortDate(active.candidateRegOpensAt)} — ${formatShortDate(active.candidateRegClosesAt)}`],
                  ['Screening & Approval Deadline', formatShortDate(active.candidateApprovalDeadlineAt)],
                  ['Voter Accreditation Window', `${formatShortDate(active.accreditationOpensAt)} — ${formatShortDate(active.accreditationClosesAt)}`],
                  ['Electronic Voting Window', `${formatShortDate(active.votingOpensAt)} — ${formatShortDate(active.votingClosesAt)}`],
                ].map(([label, range]) => (
                  <div key={label} className="py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                    <dt className="text-sm font-medium text-[#242424]">{label}</dt>
                    <dd className="text-sm font-mono text-[#5C5C58] tabular-nums">{range}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="lg:col-span-5 space-y-4">
              <h2 className="text-2xl font-bold text-[#242424]">Direct Portal Access</h2>
              <p className="text-sm text-[#5C5C58]">
                Select the portal matching your role. Candidate registration and voter accreditation are independent processes.
              </p>
              <div className="space-y-3 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'login-student' })}
                  className="w-full text-left p-4 rounded-lg border border-[#E5E5E2] hover:border-[#E7742B] transition-colors flex items-center justify-between gap-4 cursor-pointer"
                >
                  <div>
                    <p className="text-sm font-semibold text-[#242424]">Student / Voter Portal</p>
                    <p className="text-xs text-[#5C5C58] mt-0.5">Approval status, contact OTP & anonymous ballot booth</p>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#E7742B] shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'login-candidate' })}
                  className="w-full text-left p-4 rounded-lg border border-[#E5E5E2] hover:border-[#242424] transition-colors flex items-center justify-between gap-4 cursor-pointer"
                >
                  <div>
                    <p className="text-sm font-semibold text-[#242424]">Candidate Portal</p>
                    <p className="text-xs text-[#5C5C58] mt-0.5">Submit nomination, portrait & manifesto</p>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#5C5C58] shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'login-admin' })}
                  className="w-full text-left p-4 rounded-lg border border-[#E5E5E2] hover:border-[#242424] transition-colors flex items-center justify-between gap-4 cursor-pointer"
                >
                  <div>
                    <p className="text-sm font-semibold text-[#242424]">Election Committee Portal</p>
                    <p className="text-xs text-[#5C5C58] mt-0.5">Role-scoped administration, audit logs & publication</p>
                  </div>
                  <Lock className="w-4 h-4 text-[#5C5C58] shrink-0" />
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Featured Approved Candidates */}
      {featuredCandidates.length > 0 && (
        <section className="py-16 border-b border-[#E5E5E2]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h2 className="text-2xl sm:text-3xl font-bold text-[#242424]">Approved Candidates Spotlight</h2>
                <p className="mt-1 text-sm text-[#5C5C58]">
                  Only committee-cleared and published profiles appear below. No login required.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate({ page: 'candidates' })}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#E7742B] hover:underline cursor-pointer whitespace-nowrap"
              >
                View all {overview.summary.approvedCandidatesCount} candidates
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {featuredCandidates.slice(0, 4).map((cand) => (
                <article
                  key={cand.id}
                  onClick={() => onNavigate({ page: 'candidate-detail', candidateId: cand.id })}
                  className="group border border-[#E5E5E2] rounded-lg overflow-hidden bg-white hover:border-[#242424] transition-colors cursor-pointer flex flex-col"
                >
                  <CandidatePortrait
                    name={cand.displayName}
                    departmentCode={cand.departmentCode}
                    photoUrl={cand.photoUrl}
                  />
                  <div className="p-4 flex-1 flex flex-col">
                    <p className="text-xs text-[#C85A17] font-medium">{cand.positionTitle}</p>
                    <h3 className="mt-1 text-base font-bold text-[#242424] group-hover:text-[#E7742B] transition-colors">
                      {cand.displayName}
                    </h3>
                    <p className="mt-1 text-xs text-[#5C5C58]">
                      {cand.departmentName}
                      {cand.academicLevel ? ` · ${cand.academicLevel}L` : ''}
                    </p>
                    <p className="mt-3 text-xs text-[#5C5C58] leading-relaxed line-clamp-3 flex-1">
                      {cand.manifestoIntro}
                    </p>
                    <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[#242424] group-hover:text-[#E7742B]">
                      View Full Manifesto
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Latest Announcements */}
      <section className="py-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-end justify-between gap-4">
            <h2 className="text-2xl font-bold text-[#242424]">Latest Official Announcements</h2>
            <button
              type="button"
              onClick={() => onNavigate({ page: 'announcements' })}
              className="text-sm font-medium text-[#E7742B] hover:underline cursor-pointer whitespace-nowrap"
            >
              All notices
            </button>
          </div>
          <div className="mt-6 divide-y divide-[#E5E5E2] border-y border-[#E5E5E2]">
            {overview.announcements.slice(0, 3).map((ann) => (
              <div key={ann.id} className="py-5 grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-3 text-xs text-[#5C5C58] font-mono tabular-nums">
                  {formatShortDate(ann.publishedAt)} · {ann.category}
                </div>
                <div className="md:col-span-9">
                  <h3 className="text-base font-semibold text-[#242424]">{ann.title}</h3>
                  <p className="mt-1.5 text-sm text-[#5C5C58] leading-relaxed">{ann.body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

export function AboutPage({ onNavigate }: { onNavigate: (next: AppRoute) => void }) {
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-10">
      <div>
        <p className="text-xs text-[#5C5C58]">About DEPT-VOTE · Institutional Overview</p>
        <h1 className="mt-2 text-3xl sm:text-4xl font-bold text-[#242424]">
          Built for Credible, Auditable Faculty Elections
        </h1>
        <p className="mt-4 text-base text-[#5C5C58] leading-relaxed max-w-prose">
          DEPT-VOTE is the official electronic student election management platform for the Faculty of Engineering under the Nigerian Universities Engineering Students Association (NUESA). It supports 500–1,000+ eligible undergraduate voters across multiple academic departments and multiple election cycles over time.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {[
          {
            title: 'Official Register Integrity',
            body: 'Only students appearing on the verified register imported by the Election Committee can accredit or nominate. Arbitrary self-registration is strictly blocked.',
          },
          {
            title: 'Separated Ballot Storage',
            body: 'Voter identities, student accounts, and committee approval records reside in a separate domain from anonymous ballot records. No matriculation number is stored with vote choices.',
          },
          {
            title: 'Automatic Constitutional Ballots',
            body: 'Positions with zero approved candidates are omitted; single-candidate positions use YES/NO voting (where a tie does not elect); multi-candidate races allow one selection.',
          },
          {
            title: 'Honest Security Disclosure',
            body: 'While relational separation prevents ordinary queries and staff from linking voters to choices, DEPT-VOTE does not claim mathematical anonymity or tamper-proof immunity without an independent external cryptographic audit.',
          },
        ].map((item) => (
          <div key={item.title} className="p-6 border border-[#E5E5E2] rounded-lg">
            <h2 className="text-base font-semibold text-[#242424]">{item.title}</h2>
            <p className="mt-2 text-sm text-[#5C5C58] leading-relaxed">{item.body}</p>
          </div>
        ))}
      </div>

      <div className="p-6 bg-[#F7F7F5] border border-[#E5E5E2] rounded-lg space-y-3">
        <h2 className="text-base font-semibold text-[#242424]">Data Protection (NDPA Compliance)</h2>
        <p className="text-sm text-[#5C5C58] leading-relaxed">
          DEPT-VOTE does not collect or store facial images or biometric templates. Contact details are masked in administrative review tables, passwords and OTPs are stored strictly as salted cryptographic hashes, and ballots are detached from voter identities.
        </p>
        <div className="pt-2">
          <button
            type="button"
            onClick={() => onNavigate({ page: 'guidelines' })}
            className="text-sm font-semibold text-[#E7742B] hover:underline cursor-pointer"
          >
            Read full election guidelines →
          </button>
        </div>
      </div>
    </div>
  );
}

export function ElectionInfoPage({
  overview,
  onNavigate,
}: {
  overview: PublicOverviewData;
  onNavigate: (next: AppRoute) => void;
}) {
  const active = overview.activeElection;
  if (!active) return null;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-12">
      <div className="border-b border-[#E5E5E2] pb-8">
        <div className="text-xs text-[#5C5C58] flex flex-wrap items-center gap-2">
          <span>{active.academicSession} Session</span>
          <span aria-hidden="true">·</span>
          <StatusText tone="success" label={ELECTION_STATUS_LABELS[active.status]} />
          <span aria-hidden="true">·</span>
          <span>Candidate list: {active.candidateListLocked ? 'Locked' : 'Open for review'}</span>
        </div>
        <h1 className="mt-2 text-3xl sm:text-4xl font-bold text-[#242424]">{active.title}</h1>
        <p className="mt-3 text-base text-[#5C5C58] leading-relaxed max-w-prose">{active.description}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => onNavigate({ page: 'faculty' })}
            className="px-4 py-2 text-sm font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
          >
            Faculty Overview
          </button>
          <button
            type="button"
            onClick={() => onNavigate({ page: 'departments' })}
            className="px-4 py-2 text-sm font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
          >
            Participating Departments
          </button>
          <button
            type="button"
            onClick={() => onNavigate({ page: 'turnout' })}
            className="px-4 py-2 text-sm font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
          >
            Live Voter Turnout
          </button>
          <button
            type="button"
            onClick={() => onNavigate({ page: 'verify-receipt' })}
            className="px-4 py-2 text-sm font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
          >
            Verify Ballot Receipt
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <RegistrationCountdown
          kind="registration"
          opensAtIso={active.accreditationOpensAt || active.candidateRegOpensAt}
          closesAtIso={active.accreditationClosesAt || active.candidateRegClosesAt}
          serverTimeIso={overview.serverTimeIso}
          label="Student & Candidate Registration Deadline"
          variant="card"
          onActionClick={() => onNavigate({ page: 'login-student' })}
        />
        <RegistrationCountdown
          kind="voting"
          opensAtIso={active.votingOpensAt}
          closesAtIso={active.votingClosesAt}
          serverTimeIso={overview.serverTimeIso}
          label="Electronic Voting Window"
          variant="card"
          ctaLabel={active.status === 'voting_open' ? 'Vote Now' : 'Go to Voter Portal'}
          onActionClick={() => onNavigate({ page: 'login-student' })}
        />
      </div>

      <section>
        <h2 className="text-xl font-bold text-[#242424] flex items-center gap-2">
          <Calendar className="w-5 h-5 text-[#E7742B]" />
          Key Dates (Trusted Server Time)
        </h2>
        <div className="mt-4 overflow-x-auto border border-[#E5E5E2] rounded-lg">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-xs text-[#5C5C58]">
              <tr>
                <th className="py-3 px-4 font-semibold">Milestone</th>
                <th className="py-3 px-4 font-semibold">Opens</th>
                <th className="py-3 px-4 font-semibold">Closes / Deadline</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5E2] font-mono text-xs tabular-nums">
              <tr>
                <td className="py-3.5 px-4 font-sans text-sm font-medium text-[#242424]">Candidate Registration</td>
                <td className="py-3.5 px-4 text-[#5C5C58]">{formatDateTime(active.candidateRegOpensAt)}</td>
                <td className="py-3.5 px-4 text-[#5C5C58]">{formatDateTime(active.candidateRegClosesAt)}</td>
              </tr>
              <tr>
                <td className="py-3.5 px-4 font-sans text-sm font-medium text-[#242424]">Candidate Approval Deadline</td>
                <td className="py-3.5 px-4 text-[#5C5C58]">—</td>
                <td className="py-3.5 px-4 text-[#5C5C58]">{formatDateTime(active.candidateApprovalDeadlineAt)}</td>
              </tr>
              <tr>
                <td className="py-3.5 px-4 font-sans text-sm font-medium text-[#242424]">Voter Accreditation</td>
                <td className="py-3.5 px-4 text-[#5C5C58]">{formatDateTime(active.accreditationOpensAt)}</td>
                <td className="py-3.5 px-4 text-[#5C5C58]">{formatDateTime(active.accreditationClosesAt)}</td>
              </tr>
              <tr>
                <td className="py-3.5 px-4 font-sans text-sm font-medium text-[#242424]">Electronic Voting</td>
                <td className="py-3.5 px-4 text-[#5C5C58]">{formatDateTime(active.votingOpensAt)}</td>
                <td className="py-3.5 px-4 text-[#5C5C58]">{formatDateTime(active.votingClosesAt)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="text-xl font-bold text-[#242424]">Configured Electoral Positions & Ballot Modes</h2>
        <p className="mt-1 text-sm text-[#5C5C58]">
          Abstention option for this election:{' '}
          <strong className="text-[#242424]">{active.settings.allowAbstention ? 'Enabled (counted separately)' : 'Disabled'}</strong>
        </p>
        <div className="mt-4 overflow-x-auto border border-[#E5E5E2] rounded-lg">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-xs text-[#5C5C58]">
              <tr>
                <th className="py-3 px-4 font-semibold">Position</th>
                <th className="py-3 px-4 font-semibold">Min Level</th>
                <th className="py-3 px-4 font-semibold text-right">Approved</th>
                <th className="py-3 px-4 font-semibold">Automatic Ballot Type</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5E2]">
              {overview.positions.map((pos) => (
                <tr key={pos.id}>
                  <td className="py-3 px-4 font-medium text-[#242424]">{pos.title}</td>
                  <td className="py-3 px-4 font-mono text-xs text-[#5C5C58] tabular-nums">{pos.minLevel}L</td>
                  <td className="py-3 px-4 font-mono text-xs text-right tabular-nums">{pos.approvedCandidateCount ?? 0}</td>
                  <td className="py-3 px-4 text-xs">
                    {pos.ballotMode === 'contested' && <StatusText tone="success" label="Contested (Single choice)" />}
                    {pos.ballotMode === 'uncontested' && <StatusText tone="accent" label="Uncontested (YES / NO)" />}
                    {pos.ballotMode === 'omitted' && <StatusText tone="neutral" label="Omitted (0 candidates)" />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="p-6 bg-[#F7F7F5] border border-[#E5E5E2] rounded-lg">
        <h2 className="text-lg font-semibold text-[#242424]">Voter Eligibility Rules</h2>
        <p className="mt-2 text-sm text-[#5C5C58] leading-relaxed">{active.eligibilityRules}</p>
      </section>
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
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-8">
      <div className="flex items-center gap-4">
        <NuesaLogo size={56} />
        <div>
          <p className="text-xs text-[#5C5C58]">Faculty Code: {overview.faculty.code} · Multi-Faculty Architecture Ready</p>
          <h1 className="text-3xl font-bold text-[#242424]">{overview.faculty.name}</h1>
        </div>
      </div>

      <p className="text-base text-[#5C5C58] leading-relaxed max-w-prose">
        {overview.faculty.description}
      </p>

      <dl className="divide-y divide-[#E5E5E2] border-y border-[#E5E5E2]">
        <div className="py-4 flex justify-between gap-4">
          <dt className="text-sm text-[#5C5C58]">Official Association Tagline</dt>
          <dd className="text-sm font-medium text-[#242424]">{overview.faculty.tagline}</dd>
        </div>
        <div className="py-4 flex justify-between gap-4">
          <dt className="text-sm text-[#5C5C58]">Dean of Faculty</dt>
          <dd className="text-sm font-medium text-[#242424]">{overview.faculty.deanName}</dd>
        </div>
        <div className="py-4 flex justify-between gap-4">
          <dt className="text-sm text-[#5C5C58]">Accredited Departments</dt>
          <dd className="text-sm font-mono font-medium text-[#242424] tabular-nums">{overview.departments.length}</dd>
        </div>
        <div className="py-4 flex justify-between gap-4">
          <dt className="text-sm text-[#5C5C58]">Academic Levels Supported</dt>
          <dd className="text-sm font-mono font-medium text-[#242424] tabular-nums">100L · 200L · 300L · 400L · 500L</dd>
        </div>
      </dl>

      <button
        type="button"
        onClick={() => onNavigate({ page: 'departments' })}
        className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-md cursor-pointer"
      >
        View Participating Departments
        <ArrowRight className="w-4 h-4" />
      </button>
    </div>
  );
}

export function DepartmentsPage({ overview }: { overview: PublicOverviewData }) {
  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-8">
      <div>
        <p className="text-xs text-[#5C5C58]">{overview.faculty.name}</p>
        <h1 className="mt-1 text-3xl font-bold text-[#242424]">Participating Departments</h1>
        <p className="mt-2 text-sm text-[#5C5C58]">
          Each student record belongs to a single department and faculty, allowing department-scoped accreditation, officer administration, and turnout reporting.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {overview.departments.map((dept) => (
          <div key={dept.id} className="p-6 border border-[#E5E5E2] rounded-lg bg-white">
            <div className="flex items-center justify-between gap-4">
              <span className="font-mono text-xs font-semibold text-[#E7742B]">{dept.code}</span>
              <span className="font-mono text-xs text-[#5C5C58] tabular-nums">
                {dept.studentCount ?? 0} registered voters
              </span>
            </div>
            <h2 className="mt-2 text-lg font-bold text-[#242424]">{dept.name}</h2>
            <p className="mt-1 text-sm text-[#5C5C58]">Head of Department: {dept.hodName}</p>
            <p className="mt-3 text-xs text-[#1E822C] font-medium flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Active in {overview.activeElection?.academicSession ?? '2025/2026'} General Election
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function GuidelinesPage({ overview }: { overview: PublicOverviewData }) {
  const paragraphs = (overview.activeElection?.guidelines ?? '').split('\n\n').filter(Boolean);
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-8">
      <div>
        <p className="text-xs text-[#5C5C58]">Independent Electoral Committee · Official Rules</p>
        <h1 className="mt-1 text-3xl font-bold text-[#242424]">Election Guidelines</h1>
      </div>

      <div className="divide-y divide-[#E5E5E2] border-y border-[#E5E5E2]">
        {paragraphs.map((p, idx) => (
          <p key={idx} className="py-5 text-sm sm:text-base text-[#242424] leading-relaxed max-w-prose">
            {p}
          </p>
        ))}
      </div>

      <div className="p-6 bg-[#F7F7F5] border border-[#E5E5E2] rounded-lg space-y-2">
        <h2 className="text-base font-semibold text-[#242424] flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#25A937]" />
          Accessibility & Manual Identity Recovery
        </h2>
        <p className="text-sm text-[#5C5C58] leading-relaxed">
          Students experiencing camera faults, assistive technology needs, or lost/replaced mobile phones may visit the Faculty Electoral Help Desk with a valid physical university ID card. Authorized Technical Officers can approve an audited manual verification or device recovery override.
        </p>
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
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-8">
      <div>
        <h1 className="text-3xl font-bold text-[#242424]">Official Announcements</h1>
        <p className="mt-2 text-sm text-[#5C5C58]">
          Verified bulletins published by the NUESA Independent Electoral Committee.
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5 p-1 bg-[#F7F7F5] border border-[#E5E5E2] rounded-lg w-fit">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setSelected(cat)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              selected === cat ? 'bg-white text-[#242424] shadow-xs font-semibold' : 'text-[#5C5C58] hover:text-[#242424]'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="space-y-6">
        {filtered.map((ann) => (
          <article key={ann.id} className="p-6 border border-[#E5E5E2] rounded-lg bg-white">
            <div className="text-xs text-[#5C5C58] flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[#C85A17]">{ann.category}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{formatDateTime(ann.publishedAt)}</span>
              <span aria-hidden="true">·</span>
              <span>{ann.authorLabel}</span>
            </div>
            <h2 className="mt-2 text-xl font-bold text-[#242424]">{ann.title}</h2>
            <p className="mt-3 text-sm text-[#5C5C58] leading-relaxed max-w-prose">{ann.body}</p>
          </article>
        ))}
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
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-14 grid grid-cols-1 lg:grid-cols-12 gap-12">
      <div className="lg:col-span-5 space-y-6">
        <div>
          <h1 className="text-3xl font-bold text-[#242424]">Contact & Help Desk</h1>
          <p className="mt-2 text-sm text-[#5C5C58] leading-relaxed">
            Reach the Independent Electoral Committee for register discrepancies, student account approval inquiries, OTP delivery support, or candidate screening assistance.
          </p>
        </div>

        <div className="space-y-4 text-sm text-[#242424] border-t border-[#E5E5E2] pt-6">
          <div className="flex items-start gap-3">
            <MapPin className="w-4 h-4 text-[#E7742B] mt-0.5 shrink-0" />
            <div>
              <p className="font-semibold">Electoral Secretariat</p>
              <p className="text-[#5C5C58]">Room 204, NUESA Complex, Faculty of Engineering</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Mail className="w-4 h-4 text-[#E7742B] mt-0.5 shrink-0" />
            <div>
              <p className="font-semibold">Official Support Email</p>
              <p className="font-mono text-xs text-[#5C5C58]">elections@nuesa-faculty.edu.ng</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Phone className="w-4 h-4 text-[#E7742B] mt-0.5 shrink-0" />
            <div>
              <p className="font-semibold">Voting-Day Technical Desk</p>
              <p className="font-mono text-xs text-[#5C5C58]">08:00 – 17:00 WAT (Mon–Sat)</p>
            </div>
          </div>
        </div>
      </div>

      <div className="lg:col-span-7">
        <div className="p-6 sm:p-8 border border-[#E5E5E2] rounded-lg bg-white">
          <h2 className="text-lg font-bold text-[#242424]">Submit a Support Inquiry</h2>
          {submitted ? (
            <div className="mt-6 p-5 bg-[#F7F7F5] border border-[#25A937] rounded-md space-y-2">
              <p className="text-sm font-semibold text-[#1E822C]">Inquiry Logged</p>
              <p className="text-sm text-[#5C5C58]">
                Thank you, {name}. Bring your physical university ID card if your request involves an official student register correction or account restoration.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSubmitted(false);
                  setMessage('');
                }}
                className="text-xs font-semibold text-[#242424] underline cursor-pointer"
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
                  <label className="block text-xs font-medium text-[#242424] mb-1.5">Full Name</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Zainab Lawal"
                    className="w-full px-3 py-2 text-sm border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#242424] mb-1.5">Matriculation Number</label>
                  <input
                    required
                    value={matric}
                    onChange={(e) => setMatric(e.target.value)}
                    placeholder="ENG/CIE/2023/009"
                    className="w-full px-3 py-2 text-sm font-mono border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#242424] mb-1.5">Issue Category</label>
                <select
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E5E5E2] rounded-md bg-white focus:border-[#E7742B]"
                >
                  <option>Register / Matriculation Missing</option>
                  <option>Student Account Approval Status</option>
                  <option>OTP / Password Recovery Assistance</option>
                  <option>Official Record Correction Inquiry</option>
                  <option>Candidate Nomination Inquiry</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#242424] mb-1.5">Details</label>
                <textarea
                  required
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Describe your issue concisely (never share your password or OTP code)."
                  className="w-full px-3 py-2 text-sm border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
                />
              </div>
              <button
                type="submit"
                className="px-5 py-2.5 text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-md cursor-pointer"
              >
                Submit Support Request
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
