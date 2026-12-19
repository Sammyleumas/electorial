import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileWarning,
  History,
  LogOut,
  Printer,
  RefreshCw,
  ShieldCheck,
  Vote,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { NuesaLogo } from '../components/Brand.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { RegistrationCountdown } from '../components/RegistrationCountdown.tsx';
import { apiFetch } from '../lib/api.ts';
import type {
  AuthSessionUser,
  BallotPositionItem,
  BallotSelectionInput,
  StudentAccountStatus,
  StudentApprovalPortalState,
  StudentCorrectionRequest,
  VotingReceipt,
} from '../shared/types.ts';

interface Props {
  user: AuthSessionUser;
  onLogout: () => void;
  onNavigate: (next: AppRoute) => void;
}

type PortalTab = 'overview' | 'ballot' | 'corrections' | 'history';

const BANNER_STYLE: Record<StudentAccountStatus, string> = {
  approved: 'bg-[#F0FDF4] border-[#25A937] text-[#1E822C]',
  pending_admin_approval: 'bg-[#FFF7ED] border-[#E7742B] text-[#9A3412]',
  pending_verification: 'bg-[#FFFBEB] border-[#D97706] text-[#92400E]',
  registered: 'bg-[#F7F7F5] border-[#D4D4D0] text-[#242424]',
  unregistered: 'bg-[#F7F7F5] border-[#D4D4D0] text-[#5C5C58]',
  rejected: 'bg-[#FEF2F2] border-[#B91C1C] text-[#991B1B]',
  suspended: 'bg-[#FEF3C7] border-[#D97706] text-[#92400E]',
  revoked: 'bg-[#FEE2E2] border-[#991B1B] text-[#7F1D1D]',
};

function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function StudentPortal({ user, onLogout, onNavigate }: Props) {
  const [tab, setTab] = useState<PortalTab>('overview');
  const [state, setState] = useState<StudentApprovalPortalState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Correction request state
  const [corrField, setCorrField] =
    useState<StudentCorrectionRequest['fieldName']>('academic_level');
  const [corrValue, setCorrValue] = useState('');
  const [corrNote, setCorrNote] = useState('');
  const [corrBusy, setCorrBusy] = useState(false);

  // Anonymous ballot booth state
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authExpiresAt, setAuthExpiresAt] = useState<string | null>(null);
  const [ballot, setBallot] = useState<BallotPositionItem[]>([]);
  const [selections, setSelections] = useState<Record<string, BallotSelectionInput>>({});
  const [reviewStep, setReviewStep] = useState(false);
  const [ballotBusy, setBallotBusy] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string>('');
  const [submittedReceipt, setSubmittedReceipt] = useState<VotingReceipt | null>(null);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<StudentApprovalPortalState>('/api/student/state');
      setState(data);
      if (data.voting.receipt) {
        setSubmittedReceipt(data.voting.receipt);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load student portal.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setCorrBusy(true);
    try {
      await apiFetch('/api/student/correction-requests', {
        method: 'POST',
        body: {
          fieldName: corrField,
          requestedValue: corrValue.trim(),
          supportingNote: corrNote.trim(),
        },
      });
      setCorrValue('');
      setCorrNote('');
      setNotice(
        'Correction request submitted to the Election Committee. Official register values remain read-only until verified.'
      );
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit correction request.');
    } finally {
      setCorrBusy(false);
    }
  };

  const handleAuthorizeBallot = async () => {
    if (!state) return;
    setError(null);
    setNotice(null);
    setBallotBusy(true);
    try {
      const res = await apiFetch<{
        authorizationToken: string;
        expiresAt: string;
        ballot: BallotPositionItem[];
      }>('/api/student/ballot/authorize', {
        method: 'POST',
        body: { electionId: state.election.id },
      });
      setAuthToken(res.authorizationToken);
      setAuthExpiresAt(res.expiresAt);
      setBallot(res.ballot);
      setSelections({});
      setReviewStep(false);
      setIdempotencyKey(`ballot-${crypto.randomUUID()}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unlock anonymous ballot.');
    } finally {
      setBallotBusy(false);
    }
  };

  const handleSubmitAnonymousBallot = async () => {
    if (!state || !authToken) return;
    const missing = ballot.filter((b) => !selections[b.positionId]);
    if (missing.length > 0) {
      setError(`Please select a choice (or abstain where allowed) for: ${missing[0].title}`);
      return;
    }
    setError(null);
    setBallotBusy(true);
    try {
      const res = await apiFetch<{ receipt: VotingReceipt; wasDuplicateRetry: boolean }>(
        '/api/student/ballot/submit',
        {
          method: 'POST',
          body: {
            electionId: state.election.id,
            authorizationToken: authToken,
            idempotencyKey,
            selections: ballot.map((b) => selections[b.positionId]),
          },
        }
      );
      setSubmittedReceipt(res.receipt);
      setAuthToken(null);
      setBallot([]);
      setReviewStep(false);
      setNotice('Your anonymous ballot has been recorded. Save or print your non-revealing receipt.');
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ballot submission failed.');
    } finally {
      setBallotBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F7F5] text-[#242424]">
      {/* Top Bar */}
      <header className="bg-white border-b border-[#E5E5E2] sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <NuesaLogo size={34} />
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#242424] truncate">DEPT-VOTE Student Portal</p>
              <p className="text-[11px] font-mono text-[#5C5C58] truncate">
                {user.fullName} • {user.matricNumber}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate({ page: 'home' })}
              className="px-2.5 py-1.5 text-xs font-medium text-[#5C5C58] hover:text-[#242424] inline-flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Public Site</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="px-3 py-1.5 text-xs font-semibold border border-[#E5E5E2] rounded-md hover:border-[#242424] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-6 sm:py-8 space-y-6">
        {error && (
          <div className="p-3.5 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-md">
            {error}
          </div>
        )}
        {notice && (
          <div className="p-3.5 text-xs text-[#1E822C] bg-[#F0FDF4] border border-[#25A937]/40 rounded-md">
            <p>{notice}</p>
          </div>
        )}

        {loading && !state ? (
          <div className="bg-white border border-[#E5E5E2] rounded-lg p-10 text-center text-sm text-[#5C5C58]">
            Loading your student verification &amp; eligibility record…
          </div>
        ) : state ? (
          <>
            {/* Prominent Status Banner */}
            <div className={`border rounded-lg p-5 space-y-1.5 ${BANNER_STYLE[state.account.status]}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-bold flex items-center gap-2">
                  {state.account.status === 'approved' ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : (
                    <AlertTriangle className="w-4 h-4" />
                  )}
                  Account Status: {state.account.statusLabel}
                </p>
                <button
                  type="button"
                  onClick={() => void loadState()}
                  className="text-xs font-semibold underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Refresh Status
                </button>
              </div>
              <p className="text-xs leading-relaxed">{state.account.statusMessage}</p>
              {state.account.latestDecisionReason && (
                <p className="text-xs pt-1">
                  <strong>Committee Note:</strong> {state.account.latestDecisionReason}
                </p>
              )}
            </div>

            {/* 3 Strictly Separated Status Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-white border border-[#E5E5E2] rounded-lg p-4 space-y-1">
                <p className="text-[11px] uppercase tracking-wide text-[#5C5C58] font-medium">
                  1. Account Approval
                </p>
                <p className="text-base font-bold text-[#242424]">{state.account.statusLabel}</p>
                <p className="text-[11px] text-[#5C5C58]">{state.account.matchLabel}</p>
              </div>
              <div className="bg-white border border-[#E5E5E2] rounded-lg p-4 space-y-1">
                <p className="text-[11px] uppercase tracking-wide text-[#5C5C58] font-medium">
                  2. Election Eligibility
                </p>
                <p
                  className={`text-base font-bold capitalize ${
                    state.accessCheck.eligibilityStatus === 'eligible'
                      ? 'text-[#1E822C]'
                      : 'text-[#B91C1C]'
                  }`}
                >
                  {state.accessCheck.eligibilityStatus.replace(/_/g, ' ')}
                </p>
                <p className="text-[11px] text-[#5C5C58] truncate">{state.election.title}</p>
              </div>
              <div className="bg-white border border-[#E5E5E2] rounded-lg p-4 space-y-1">
                <p className="text-[11px] uppercase tracking-wide text-[#5C5C58] font-medium">
                  3. Participation Status
                </p>
                <p className="text-base font-bold capitalize text-[#242424]">
                  {state.accessCheck.participationStatus.replace(/_/g, ' ')}
                </p>
                <p className="text-[11px] text-[#5C5C58]">
                  Election state:{' '}
                  <span className="uppercase font-mono">{state.election.status.replace(/_/g, ' ')}</span>
                </p>
              </div>
            </div>

            {/* Live Registration & Voting Countdowns */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <RegistrationCountdown
                kind="registration"
                opensAtIso={state.election.accreditationOpensAt}
                closesAtIso={state.election.accreditationClosesAt}
                variant="compact"
              />
              <RegistrationCountdown
                kind="voting"
                opensAtIso={state.election.votingOpensAt}
                closesAtIso={state.election.votingClosesAt}
                variant="compact"
              />
            </div>

            {/* Navigation Tabs */}
            <div className="flex flex-wrap gap-1 border-b border-[#E5E5E2]">
              {(
                [
                  ['overview', 'Profile & Register Record', ShieldCheck],
                  ['ballot', 'Anonymous Ballot Booth', Vote],
                  ['corrections', `Correction Requests (${state.correctionRequests.length})`, FileWarning],
                  ['history', `Approval History (${state.approvalHistory.length})`, History],
                ] as Array<[PortalTab, string, typeof ShieldCheck]>
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`px-3.5 py-2.5 text-xs font-semibold inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                    tab === id
                      ? 'border-[#E7742B] text-[#242424]'
                      : 'border-transparent text-[#5C5C58] hover:text-[#242424]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              ))}
            </div>

            {/* TAB: OVERVIEW */}
            {tab === 'overview' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                {/* Read-Only Official Register Details */}
                <div className="bg-white border border-[#E5E5E2] rounded-lg p-5 space-y-4">
                  <div>
                    <h2 className="text-sm font-bold text-[#242424]">
                      Student Profile &amp; Official Register Record
                    </h2>
                    <p className="text-[11px] text-[#5C5C58] mt-0.5">
                      Verified from the official faculty student register (read-only).
                    </p>
                  </div>
                  <dl className="divide-y divide-[#E5E5E2] text-xs">
                    {[
                      ['Full Name', state.student.fullName],
                      ['Matriculation No.', state.student.matricNumber],
                      [
                        'Department',
                        `${state.student.departmentCode} — ${state.student.departmentName}`,
                      ],
                      ['Academic Level', `${state.student.academicLevel} Level`],
                      ['Academic Session', state.student.academicSession || state.election.academicSession],
                      ['Academic Standing', (state.student.studentStatus || 'active').toUpperCase()],
                      ['Recovery Email', state.account.email || 'Not provided'],
                    ].map(([k, v]) => (
                      <div key={k} className="py-2.5 flex items-center justify-between gap-3">
                        <dt className="text-[#5C5C58]">{k}</dt>
                        <dd className="font-medium text-[#242424] text-right">{v}</dd>
                      </div>
                    ))}
                  </dl>
                  <button
                    type="button"
                    onClick={() => setTab('corrections')}
                    className="text-xs font-semibold text-[#E7742B] hover:underline cursor-pointer"
                  >
                    Spot an error? Submit a Register Correction Request →
                  </button>
                </div>

                <div className="space-y-4">
                  {/* Participation / Voting Access Card */}
                  <div className="bg-white border border-[#E5E5E2] rounded-lg p-5 space-y-3">
                    <h2 className="text-sm font-bold text-[#242424]">
                      Voting Instructions &amp; Access
                    </h2>
                    <ol className="text-xs text-[#5C5C58] space-y-1.5 list-decimal list-inside leading-relaxed">
                      <li>Review approved candidates and manifestos on the Candidates page.</li>
                      <li>When an eligible election is open, open the anonymous ballot booth below.</li>
                      <li>Select one choice per position, review carefully, and submit once.</li>
                      <li>Keep your confirmation receipt — your ballot selections stay completely anonymous.</li>
                    </ol>

                    <div className="flex flex-wrap gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => onNavigate({ page: 'candidates' })}
                        className="px-3.5 py-2 text-xs font-semibold border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
                      >
                        View Candidates
                      </button>
                      {state.voting.hasVoted || submittedReceipt ? (
                        <button
                          type="button"
                          onClick={() => setTab('ballot')}
                          className="px-3.5 py-2 text-xs font-semibold text-[#1E822C] bg-[#F0FDF4] border border-[#25A937] rounded-md cursor-pointer inline-flex items-center gap-1.5"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          View Participation Receipt
                        </button>
                      ) : state.accessCheck.allowed ? (
                        <button
                          type="button"
                          onClick={() => setTab('ballot')}
                          className="px-4 py-2 text-xs font-semibold text-white bg-[#25A937] hover:bg-[#1E822C] rounded-md cursor-pointer inline-flex items-center gap-1.5"
                        >
                          <Vote className="w-3.5 h-3.5" />
                          Enter Anonymous Ballot Booth
                        </button>
                      ) : (
                        <span className="px-3 py-2 text-xs text-[#5C5C58] bg-[#F7F7F5] border border-[#E5E5E2] rounded-md">
                          Voting currently unavailable
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Available Elections */}
                  {state.availableElections && state.availableElections.length > 0 && (
                    <div className="bg-white border border-[#E5E5E2] rounded-lg p-5 space-y-3">
                      <h2 className="text-sm font-bold text-[#242424]">Available Elections</h2>
                      <div className="space-y-2.5">
                        {state.availableElections.map((el) => (
                          <div
                            key={el.id}
                            className="p-3 border border-[#E5E5E2] rounded-md bg-[#FAFAF8] text-xs space-y-1"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="font-bold text-[#242424]">{el.title}</p>
                              <span className="uppercase font-mono text-[10px] px-2 py-0.5 rounded border border-[#E5E5E2] bg-white text-[#5C5C58] shrink-0">
                                {el.status.replace(/_/g, ' ')}
                              </span>
                            </div>
                            <p className="text-[#5C5C58]">
                              {el.academicSession} · {el.candidateCount} candidate(s) ·{' '}
                              <span className="capitalize">
                                {el.eligibilityStatus.replace(/_/g, ' ')}
                              </span>
                            </p>
                            <p className="text-[11px] font-semibold">
                              {el.hasVoted ? (
                                <span className="text-[#1E822C]">Vote Submitted</span>
                              ) : el.allowed ? (
                                <span className="text-[#E7742B]">Open — Ready to Vote</span>
                              ) : (
                                <span className="text-[#5C5C58]">Not open for voting</span>
                              )}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {state.account.discrepancies.length > 0 && (
                    <div className="p-4 bg-[#FFFBEB] border border-[#D97706]/40 rounded-lg text-xs space-y-2">
                      <p className="font-bold text-[#92400E]">Flagged Registration Differences</p>
                      {state.account.discrepancies.map((d, idx) => (
                        <p key={idx} className="text-[#92400E]">
                          • <strong className="uppercase">{d.field.replace(/_/g, ' ')}</strong>:{' '}
                          {d.note}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB: ANONYMOUS BALLOT BOOTH */}
            {tab === 'ballot' && (
              <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-5">
                {submittedReceipt ? (
                  <div className="max-w-lg mx-auto py-6 text-center space-y-4">
                    <CheckCircle2 className="w-10 h-10 text-[#25A937] mx-auto" />
                    <h2 className="text-xl font-bold text-[#242424]">
                      Anonymous Ballot Submitted
                    </h2>
                    <p className="text-xs text-[#5C5C58] leading-relaxed">
                      Your participation has been recorded separately from your ballot choices. This receipt proves you voted without revealing who you voted for.
                    </p>
                    <div className="p-4 bg-[#F7F7F5] border border-[#E5E5E2] rounded-md space-y-1 text-left font-mono text-xs">
                      <p>
                        Receipt Code:{' '}
                        <strong className="text-[#242424]">{submittedReceipt.receiptCode}</strong>
                      </p>
                      <p>Election: {submittedReceipt.electionTitle}</p>
                      <p>Recorded At: {fmtDate(submittedReceipt.votedAt)}</p>
                      <p>Status: Verified • Zero Vote Selections Stored on Receipt</p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => window.print()}
                        className="px-4 py-2 text-xs font-semibold border border-[#E5E5E2] rounded-md hover:border-[#242424] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Print Verification Receipt
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onNavigate({
                            page: 'verify-receipt',
                            initialCode: submittedReceipt.receiptCode,
                          })
                        }
                        className="px-4 py-2 text-xs font-semibold text-white bg-[#242424] hover:bg-black rounded-md inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Verify Receipt Publicly
                      </button>
                    </div>
                  </div>
                ) : !authToken ? (
                  <div className="max-w-xl space-y-4">
                    <h2 className="text-lg font-bold text-[#242424]">
                      Anonymous Ballot Authorization
                    </h2>
                    <p className="text-xs text-[#5C5C58] leading-relaxed">
                      When voting is open and your account is approved and eligible, the server issues a short-lived, single-use anonymous ballot authorization token. Your ballot selections are stored detached from your matriculation number, email, and student ID.
                    </p>

                    {!state.accessCheck.allowed ? (
                      <div className="p-4 bg-[#FFF7ED] border border-[#E7742B]/40 rounded-md space-y-1.5 text-xs text-[#9A3412]">
                        <p className="font-bold">Ballot Access Currently Blocked</p>
                        {state.accessCheck.reasons.map((r, i) => (
                          <p key={i}>• {r}</p>
                        ))}
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={ballotBusy}
                        onClick={() => void handleAuthorizeBallot()}
                        className="px-5 py-3 text-sm font-semibold text-white bg-[#25A937] hover:bg-[#1E822C] rounded-md inline-flex items-center gap-2 cursor-pointer"
                      >
                        <Vote className="w-4 h-4" />
                        {ballotBusy ? 'Authorizing…' : 'Enter Anonymous Ballot Booth'}
                      </button>
                    )}
                  </div>
                ) : !reviewStep ? (
                  <div className="space-y-6">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E5E2] pb-3">
                      <div>
                        <h2 className="text-lg font-bold text-[#242424]">{state.election.title}</h2>
                        <p className="text-[11px] text-[#5C5C58]">
                          Single-use anonymous authorization active until {fmtDate(authExpiresAt)}.
                        </p>
                      </div>
                    </div>

                    {ballot.map((item) => {
                        const sel = selections[item.positionId];
                        return (
                          <div
                            key={item.positionId}
                            className="border border-[#E5E5E2] rounded-lg p-4 space-y-3"
                          >
                            <div>
                              <h3 className="text-sm font-bold text-[#242424]">
                                {item.title}
                              </h3>
                              <p className="text-[11px] text-[#5C5C58]">
                                {item.mode === 'uncontested'
                                  ? 'Single approved candidate — vote YES or NO (a tie does not elect).'
                                  : 'Contested race — select one candidate.'}
                              </p>
                            </div>

                            {item.mode === 'uncontested' && item.candidates[0] ? (
                              <div className="space-y-2">
                                <p className="text-xs font-semibold text-[#242424]">
                                  {item.candidates[0].displayName}{' '}
                                  <span className="text-[#5C5C58] font-normal">
                                    ({item.candidates[0].departmentCode}
                                    {item.candidates[0].academicLevel
                                      ? ` • ${item.candidates[0].academicLevel}L`
                                      : ''}
                                    )
                                  </span>
                                </p>
                                <div className="flex flex-wrap gap-2">
                                  {(['yes', 'no'] as const).map((choice) => (
                                    <button
                                      key={choice}
                                      type="button"
                                      onClick={() =>
                                        setSelections((prev) => ({
                                          ...prev,
                                          [item.positionId]: {
                                            positionId: item.positionId,
                                            choiceType: choice,
                                            candidateId: item.candidates[0].id,
                                          },
                                        }))
                                      }
                                      className={`px-4 py-2 text-xs font-semibold border rounded-md uppercase cursor-pointer ${
                                        sel?.choiceType === choice
                                          ? 'bg-[#242424] text-white border-[#242424]'
                                          : 'bg-white text-[#242424] border-[#E5E5E2] hover:border-[#242424]'
                                      }`}
                                    >
                                      {choice}
                                    </button>
                                  ))}
                                  {item.allowAbstention && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSelections((prev) => ({
                                          ...prev,
                                          [item.positionId]: {
                                            positionId: item.positionId,
                                            choiceType: 'abstain',
                                            candidateId: null,
                                          },
                                        }))
                                      }
                                      className={`px-4 py-2 text-xs font-medium border rounded-md cursor-pointer ${
                                        sel?.choiceType === 'abstain'
                                          ? 'bg-[#5C5C58] text-white border-[#5C5C58]'
                                          : 'bg-[#F7F7F5] text-[#5C5C58] border-[#E5E5E2]'
                                      }`}
                                    >
                                      Abstain
                                    </button>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                {item.candidates.map((cand) => {
                                  const picked =
                                    sel?.choiceType === 'candidate' && sel.candidateId === cand.id;
                                  return (
                                    <button
                                      key={cand.id}
                                      type="button"
                                      onClick={() =>
                                        setSelections((prev) => ({
                                          ...prev,
                                          [item.positionId]: {
                                            positionId: item.positionId,
                                            choiceType: 'candidate',
                                            candidateId: cand.id,
                                          },
                                        }))
                                      }
                                      className={`p-3 text-left border rounded-md transition-colors cursor-pointer ${
                                        picked
                                          ? 'border-[#25A937] bg-[#F0FDF4]'
                                          : 'border-[#E5E5E2] bg-white hover:border-[#242424]'
                                      }`}
                                    >
                                      <p className="text-xs font-bold text-[#242424]">
                                        {cand.displayName}
                                      </p>
                                      <p className="text-[11px] text-[#5C5C58]">
                                        {cand.departmentCode}
                                        {cand.academicLevel ? ` • ${cand.academicLevel}L` : ''}
                                      </p>
                                    </button>
                                  );
                                })}
                                {item.allowAbstention && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSelections((prev) => ({
                                        ...prev,
                                        [item.positionId]: {
                                          positionId: item.positionId,
                                          choiceType: 'abstain',
                                          candidateId: null,
                                        },
                                      }))
                                    }
                                    className={`p-3 text-left border rounded-md text-xs cursor-pointer ${
                                      sel?.choiceType === 'abstain'
                                        ? 'border-[#242424] bg-[#EFEFED] font-semibold'
                                        : 'border-[#E5E5E2] bg-[#F7F7F5] text-[#5C5C58]'
                                    }`}
                                  >
                                    Abstain for this position
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setReviewStep(true)}
                        className="px-5 py-2.5 text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-md cursor-pointer"
                      >
                        Review Selections Before Submitting →
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <h2 className="text-lg font-bold text-[#242424]">
                      Confirm Your Final Ballot Selections
                    </h2>
                    <p className="text-xs text-[#5C5C58]">
                      Once submitted, your ballot cannot be edited or retracted.
                    </p>
                    <div className="divide-y divide-[#E5E5E2] border border-[#E5E5E2] rounded-md text-xs">
                      {ballot.map((item) => {
                          const sel = selections[item.positionId];
                          const candName = item.candidates.find(
                            (c) => c.id === sel?.candidateId
                          )?.displayName;
                          return (
                            <div
                              key={item.positionId}
                              className="p-3 flex items-center justify-between gap-2"
                            >
                              <span className="font-semibold text-[#242424]">
                                {item.title}
                              </span>
                              <span className="font-mono text-[#242424]">
                                {!sel
                                  ? 'Not selected'
                                  : sel.choiceType === 'candidate'
                                    ? candName
                                    : sel.choiceType === 'abstain'
                                      ? 'ABSTAIN'
                                      : `${sel.choiceType.toUpperCase()} (${candName})`}
                              </span>
                            </div>
                          );
                        })}
                    </div>
                    <div className="flex flex-wrap gap-3 justify-between">
                      <button
                        type="button"
                        onClick={() => setReviewStep(false)}
                        className="px-4 py-2 text-xs font-semibold border border-[#E5E5E2] rounded-md cursor-pointer"
                      >
                        ← Edit Selections
                      </button>
                      <button
                        type="button"
                        disabled={ballotBusy}
                        onClick={() => void handleSubmitAnonymousBallot()}
                        className="px-5 py-2.5 text-sm font-semibold text-white bg-[#25A937] hover:bg-[#1E822C] rounded-md cursor-pointer"
                      >
                        {ballotBusy ? 'Submitting…' : 'Cast Anonymous Ballot Now'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB: CORRECTION REQUESTS */}
            {tab === 'corrections' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form
                  onSubmit={handleSubmitCorrection}
                  className="bg-white border border-[#E5E5E2] rounded-lg p-5 space-y-4"
                >
                  <div>
                    <h2 className="text-sm font-bold text-[#242424]">
                      Request Official Register Correction
                    </h2>
                    <p className="text-[11px] text-[#5C5C58] mt-0.5">
                      Students cannot overwrite official register fields directly. Submit a correction request for Election Committee review.
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Field to Correct</label>
                    <select
                      value={corrField}
                      onChange={(e) =>
                        setCorrField(e.target.value as StudentCorrectionRequest['fieldName'])
                      }
                      className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md bg-white"
                    >
                      <option value="full_name">Full Name</option>
                      <option value="department">Department</option>
                      <option value="academic_level">Academic Level</option>
                      <option value="email">Official Email</option>
                      <option value="phone">Official Phone</option>
                      <option value="student_status">Academic Standing / Status</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Requested Correct Value</label>
                    <input
                      required
                      value={corrValue}
                      onChange={(e) => setCorrValue(e.target.value)}
                      placeholder="e.g. 300 Level"
                      className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      Supporting Explanation (min 8 chars)
                    </label>
                    <textarea
                      required
                      minLength={8}
                      rows={3}
                      value={corrNote}
                      onChange={(e) => setCorrNote(e.target.value)}
                      placeholder="Explain why the official record needs updating…"
                      className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={corrBusy}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-md cursor-pointer"
                  >
                    {corrBusy ? 'Submitting…' : 'Submit Correction Request'}
                  </button>
                </form>

                <div className="bg-white border border-[#E5E5E2] rounded-lg p-5 space-y-3">
                  <h2 className="text-sm font-bold text-[#242424]">Your Submitted Requests</h2>
                  {state.correctionRequests.length === 0 ? (
                    <p className="text-xs text-[#5C5C58]">No correction requests submitted.</p>
                  ) : (
                    state.correctionRequests.map((r) => (
                      <div
                        key={r.id}
                        className="p-3 border border-[#E5E5E2] rounded bg-[#F7F7F5] text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold uppercase">
                            {r.fieldName.replace(/_/g, ' ')}
                          </span>
                          <span className="capitalize font-medium">{r.status}</span>
                        </div>
                        <p className="text-[#5C5C58]">
                          {r.currentValue} → <strong className="text-[#242424]">{r.requestedValue}</strong>
                        </p>
                        <p className="text-[11px] text-[#5C5C58]">{r.supportingNote}</p>
                        {r.reviewNote && (
                          <p className="text-[11px] text-[#242424] pt-1 border-t border-[#E5E5E2]">
                            <strong>Committee response:</strong> {r.reviewNote}
                          </p>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* TAB: APPROVAL HISTORY */}
            {tab === 'history' && (
              <div className="bg-white border border-[#E5E5E2] rounded-lg overflow-x-auto">
                <div className="px-4 py-3 border-b border-[#E5E5E2]">
                  <h2 className="text-sm font-bold text-[#242424]">
                    Account Verification &amp; Approval Timeline
                  </h2>
                </div>
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-[#5C5C58]">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Action</th>
                      <th className="py-2 px-3">Status Change</th>
                      <th className="py-2 px-3">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E2]">
                    {state.approvalHistory.map((h) => (
                      <tr key={h.id}>
                        <td className="py-2 px-3 font-mono text-[11px] text-[#5C5C58]">
                          {fmtDate(h.createdAt)}
                        </td>
                        <td className="py-2 px-3 font-semibold uppercase text-[11px]">
                          {h.action.replace(/_/g, ' ')}
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px] text-[#5C5C58]">
                          {h.previousStatus} → {h.newStatus}
                        </td>
                        <td className="py-2 px-3 text-[#5C5C58]">{h.reason || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : null}
      </main>
    </div>
  );
}
