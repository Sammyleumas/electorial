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
import { NotificationBell } from '../components/NotificationBell.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { RegistrationCountdown } from '../components/RegistrationCountdown.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';
import { apiFetch } from '../lib/api.ts';
import type {
  AuthSessionUser,
  StudentAccountStatus,
  StudentApprovalPortalState,
  StudentCorrectionRequest,
} from '../shared/types.ts';

interface Props {
  user: AuthSessionUser;
  onLogout: () => void;
  onNavigate: (next: AppRoute) => void;
}

type PortalTab = 'overview' | 'corrections' | 'history';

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

  // Recovery word state (existing accounts can set/update anytime)
  const [rwCurrentPassword, setRwCurrentPassword] = useState('');
  const [rwValue, setRwValue] = useState('');
  const [rwBusy, setRwBusy] = useState(false);
  const [rwOpen, setRwOpen] = useState(false);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<StudentApprovalPortalState>('/api/student/state');
      setState(data);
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

  const handleSaveRecoveryWord = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (rwValue.trim().length < 3) {
      setError('Recovery word or name must be at least 3 characters.');
      return;
    }
    setRwBusy(true);
    try {
      const res = await apiFetch<{ saved: boolean; message: string }>('/api/student/recovery-word', {
        method: 'POST',
        body: {
          currentPassword: rwCurrentPassword,
          recoveryWord: rwValue.trim(),
        },
      });
      setRwCurrentPassword('');
      setRwValue('');
      setRwOpen(false);
      setNotice(res.message || 'Recovery word saved securely.');
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save recovery word.');
    } finally {
      setRwBusy(false);
    }
  };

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
                {state?.student.fullName || user.fullName} • {user.matricNumber}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle />
            <NotificationBell onNavigate={onNavigate} />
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
                  ['overview', 'Profile & Voting Access', ShieldCheck],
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
                      [
                        'Recovery Word',
                        state.account.hasRecoveryWord ? 'Set (encrypted)' : 'Not set yet',
                      ],
                    ].map(([k, v]) => (
                      <div key={k} className="py-2.5 flex items-center justify-between gap-3">
                        <dt className="text-[#5C5C58]">{k}</dt>
                        <dd className="font-medium text-[#242424] text-right">{v}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setTab('corrections')}
                      className="text-xs font-semibold text-[#E7742B] hover:underline cursor-pointer"
                    >
                      Spot an error? Submit a Register Correction Request →
                    </button>
                    <button
                      type="button"
                      onClick={() => setRwOpen((prev) => !prev)}
                      className="text-xs font-semibold text-[#25A937] hover:underline cursor-pointer"
                    >
                      {state.account.hasRecoveryWord ? 'Change Recovery Word' : 'Set Recovery Word'}
                    </button>
                  </div>

                  {rwOpen && (
                    <form
                      onSubmit={(e) => void handleSaveRecoveryWord(e)}
                      className="mt-3 p-4 bg-[#FAF9F6] rounded-xl space-y-3 text-xs"
                    >
                      <p className="font-bold text-[#242424]">
                        {state.account.hasRecoveryWord
                          ? 'Update Password Recovery Word'
                          : 'Set Password Recovery Word'}
                      </p>
                      <p className="text-[#5C5C58] leading-relaxed">
                        Choose a memorable word or name so you can reset your password anytime if you forget it. It is encrypted and never shown to anyone.
                      </p>
                      <div className="space-y-2.5">
                        <input
                          required
                          type="password"
                          autoComplete="current-password"
                          value={rwCurrentPassword}
                          onChange={(e) => setRwCurrentPassword(e.target.value)}
                          placeholder="Confirm your current password"
                          className="w-full px-3.5 min-h-[42px] text-sm rounded-lg bg-white text-[#242424]"
                        />
                        <input
                          required
                          minLength={3}
                          maxLength={48}
                          value={rwValue}
                          onChange={(e) => setRwValue(e.target.value)}
                          placeholder="New recovery word or name (min 3 characters)"
                          className="w-full px-3.5 min-h-[42px] text-sm rounded-lg bg-white text-[#242424]"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          disabled={rwBusy}
                          className="px-4 min-h-[40px] text-xs font-semibold text-white bg-[#25A937] hover:bg-[#1E822C] rounded-lg cursor-pointer disabled:opacity-60"
                        >
                          {rwBusy ? 'Saving…' : 'Save Recovery Word'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRwOpen(false);
                            setRwCurrentPassword('');
                            setRwValue('');
                          }}
                          className="px-3 min-h-[40px] text-xs font-semibold text-[#5C5C58] hover:text-[#242424] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                <div className="space-y-4">
                  {/* Participation / Voting Access Card */}
                  <div className="bg-white border border-[#E5E5E2] rounded-lg p-5 space-y-3">
                    <h2 className="text-sm font-bold text-[#242424]">
                      Voting Instructions &amp; Access
                    </h2>
                    <ol className="text-xs text-[#5C5C58] space-y-1.5 list-decimal list-inside leading-relaxed">
                      <li>Review approved candidates and manifestos on the Candidates page.</li>
                      <li>When voting is open, click <strong>Enter Voting Portal</strong> below.</li>
                      <li>Confirm your choice for each position, review your ballot, and submit once.</li>
                      <li>Save your receipt — your choices remain completely anonymous.</li>
                    </ol>

                    {state.voting.receipt && (
                      <div className="p-3.5 bg-[#F0FDF4] border border-[#25A937]/40 rounded-md space-y-1.5 text-xs">
                        <p className="font-bold text-[#1E822C] flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Vote Submitted Successfully
                        </p>
                        <p className="font-mono text-[#242424]">
                          Receipt: <strong className="select-all">{state.voting.receipt.receiptCode}</strong>
                        </p>
                        <p className="text-[11px] text-[#5C5C58]">
                          Recorded {fmtDate(state.voting.receipt.votedAt)} · Zero selections disclosed
                        </p>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => onNavigate({ page: 'candidates' })}
                        className="px-3.5 min-h-[40px] text-xs font-semibold border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
                      >
                        View Candidates
                      </button>
                      {state.voting.hasVoted || state.voting.receipt ? (
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="px-3.5 min-h-[40px] text-xs font-semibold text-[#242424] border border-[#E5E5E2] hover:border-[#242424] rounded-md cursor-pointer inline-flex items-center gap-1.5"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          Print Receipt
                        </button>
                      ) : state.accessCheck.allowed ? (
                        <button
                          type="button"
                          onClick={() => onNavigate({ page: 'voting' })}
                          className="px-5 min-h-[44px] text-xs font-bold uppercase tracking-wide text-white bg-[#25A937] hover:bg-[#1E822C] rounded-md cursor-pointer inline-flex items-center gap-1.5"
                        >
                          <Vote className="w-4 h-4" />
                          Enter Voting Portal
                        </button>
                      ) : (
                        <span className="px-3.5 py-2.5 text-xs text-[#5C5C58] bg-[#F7F7F5] border border-[#E5E5E2] rounded-md">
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
