import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Lock,
  LogOut,
  Printer,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CandidatePortrait, NuesaLogo } from '../components/Brand.tsx';
import { LiveResultsBarGraphs } from '../components/LiveResultsBarGraphs.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import {
  ELECTION_STATUS_LABELS,
  type AuthSessionUser,
  type BallotPositionItem,
  type BallotSelectionInput,
  type StudentApprovalPortalState,
  type UnavailableBallotPosition,
  type VotingReceipt,
} from '../shared/types.ts';

interface VotingPortalPageProps {
  user: AuthSessionUser;
  onLogout: () => void;
  onNavigate: (next: AppRoute) => void;
}

interface PendingSelection {
  positionId: string;
  positionTitle: string;
  optionLabel: string;
  selection: BallotSelectionInput;
}

type BallotPhase = 'loading' | 'blocked' | 'voting' | 'review' | 'receipt';

export function VotingPortalPage({ user, onLogout, onNavigate }: VotingPortalPageProps) {
  const [phase, setPhase] = useState<BallotPhase>('loading');
  const [portalState, setPortalState] = useState<StudentApprovalPortalState | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [ballot, setBallot] = useState<BallotPositionItem[]>([]);
  const [unavailablePositions, setUnavailablePositions] = useState<UnavailableBallotPosition[]>([]);
  const [selections, setSelections] = useState<Record<string, BallotSelectionInput>>({});
  const [pendingSelection, setPendingSelection] = useState<PendingSelection | null>(null);
  const [showFinalConfirm, setShowFinalConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submitGuardRef = useRef(false);
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [receipt, setReceipt] = useState<VotingReceipt | null>(null);
  const [resultsRefreshKey, setResultsRefreshKey] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const initializeVoting = useCallback(async () => {
    setPhase('loading');
    setError(null);
    try {
      const state = await apiFetch<StudentApprovalPortalState>('/api/student/state');
      setPortalState(state);

      if (state.voting.hasVoted || state.voting.receipt) {
        setReceipt(state.voting.receipt);
        setPhase('receipt');
        return;
      }

      if (!state.accessCheck.allowed) {
        setPhase('blocked');
        return;
      }

      const authRes = await apiFetch<{
        authorizationToken: string;
        expiresAt: string;
        ballot: BallotPositionItem[];
        unavailablePositions?: UnavailableBallotPosition[];
      }>('/api/student/ballot/authorize', {
        method: 'POST',
        body: { electionId: state.election.id },
      });

      setAuthToken(authRes.authorizationToken);
      setBallot(authRes.ballot);
      setUnavailablePositions(authRes.unavailablePositions ?? []);
      setSelections({});
      setIdempotencyKey(`ballot-${crypto.randomUUID()}`);
      setPhase('voting');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open the voting portal.');
      setPhase('blocked');
    }
  }, []);

  useEffect(() => {
    void initializeVoting();
  }, [initializeVoting]);

  const handleConfirmPendingSelection = () => {
    if (!pendingSelection) return;
    setSelections((prev) => ({
      ...prev,
      [pendingSelection.positionId]: pendingSelection.selection,
    }));
    setPendingSelection(null);
    setError(null);
  };

  const allowAbstentionGlobal = Boolean(portalState?.election.settings.allowAbstention);

  const getMissingPositions = () =>
    ballot.filter((pos) => !selections[pos.positionId] && !pos.allowAbstention);

  const handleProceedToReview = () => {
    setError(null);
    const missing = getMissingPositions();
    if (missing.length > 0) {
      setError(`Please select an option for: ${missing[0].title}`);
      const el = document.getElementById(`pos-${missing[0].positionId}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setPhase('review');
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const buildSubmissionSelections = (): BallotSelectionInput[] =>
    ballot.map((pos) => {
      const sel = selections[pos.positionId];
      if (sel) return sel;
      return {
        positionId: pos.positionId,
        choiceType: 'abstain',
        candidateId: null,
      };
    });

  const handleFinalSubmit = async () => {
    if (!portalState || !authToken || submitGuardRef.current) return;
    submitGuardRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch<{ receipt: VotingReceipt; wasDuplicateRetry: boolean }>(
        '/api/student/ballot/submit',
        {
          method: 'POST',
          body: {
            electionId: portalState.election.id,
            authorizationToken: authToken,
            idempotencyKey,
            selections: buildSubmissionSelections(),
          },
        }
      );
      setReceipt(res.receipt);
      setAuthToken(null);
      setBallot([]);
      setSelections({});
      setShowFinalConfirm(false);
      setResultsRefreshKey((k) => k + 1);
      setPhase('receipt');
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    } catch (err) {
      setShowFinalConfirm(false);
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to submit your ballot. Please check your connection and try again.'
      );
    } finally {
      setSubmitting(false);
      submitGuardRef.current = false;
    }
  };

  const formatChoiceSummary = (pos: BallotPositionItem): string => {
    const sel = selections[pos.positionId];
    if (!sel || sel.choiceType === 'abstain') {
      return allowAbstentionGlobal || pos.allowAbstention ? 'Abstain (No Selection)' : 'Not selected';
    }
    const cand = pos.candidates.find((c) => c.id === sel.candidateId);
    if (sel.choiceType === 'yes') return `YES — ${cand?.displayName ?? 'Candidate'}`;
    if (sel.choiceType === 'no') return `NO — ${cand?.displayName ?? 'Candidate'}`;
    return cand?.displayName ?? 'Selected Candidate';
  };

  const selectedCount = ballot.filter((p) => Boolean(selections[p.positionId])).length;

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-[#242424] flex flex-col">
      {/* Compact Sticky Header */}
      <header className="sticky top-0 z-30 bg-white border-b border-[#E5E5E2] no-print">
        <div className="max-w-3xl mx-auto px-4 h-14 sm:h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <NuesaLogo size={30} />
            <div className="min-w-0">
              <p className="font-display text-sm font-bold text-[#242424] truncate leading-tight">
                DEPT-VOTE · VOTING
              </p>
              <p className="text-[11px] font-mono text-[#5C5C58] truncate leading-tight">
                {user.matricNumber ?? user.fullName}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate({ page: 'portal-student' })}
              className="px-2.5 min-h-[40px] text-xs font-medium text-[#5C5C58] hover:text-[#242424] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Dashboard</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="px-3 min-h-[40px] text-xs font-semibold text-[#242424] border border-[#E5E5E2] hover:border-[#242424] rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 py-6 sm:py-8 pb-28 space-y-6">
        {error && (
          <div
            role="alert"
            className="p-4 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-xl flex items-start gap-2.5"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* LOADING */}
        {phase === 'loading' && (
          <div className="bg-white border border-[#E5E5E2] rounded-2xl p-10 text-center space-y-2">
            <p className="text-base font-semibold text-[#242424]">Verifying voting eligibility…</p>
            <p className="text-sm text-[#5C5C58]">Please wait a moment.</p>
          </div>
        )}

        {/* BLOCKED / INELIGIBLE / VOTING CLOSED */}
        {phase === 'blocked' && (
          <div className="bg-white border border-[#E5E5E2] rounded-2xl p-6 sm:p-8 space-y-5">
            <div className="flex items-start gap-3">
              <div className="h-11 w-11 rounded-full bg-[#FDF2EA] text-[#E7742B] flex items-center justify-center shrink-0">
                <Lock className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h1 className="text-xl font-bold text-[#242424]">Voting Unavailable</h1>
                <p className="text-sm text-[#5C5C58]">
                  {portalState?.election.title ?? 'NUESA Faculty Election'}
                </p>
              </div>
            </div>

            {portalState && portalState.accessCheck.reasons.length > 0 ? (
              <ul className="space-y-2 text-sm text-[#242424] bg-[#FAF9F6] border border-[#E5E5E2] rounded-xl p-4">
                {portalState.accessCheck.reasons.map((r, idx) => (
                  <li key={idx} className="leading-relaxed">
                    • {r}
                  </li>
                ))}
              </ul>
            ) : !error ? (
              <p className="text-sm text-[#5C5C58]">
                Voting is not currently available for your account.
              </p>
            ) : null}

            <div className="flex flex-wrap gap-3 pt-1">
              <button
                type="button"
                onClick={() => onNavigate({ page: 'portal-student' })}
                className="px-5 min-h-[44px] text-sm font-semibold text-white bg-[#242424] hover:bg-black rounded-lg cursor-pointer"
              >
                Go to Student Dashboard
              </button>
              <button
                type="button"
                onClick={() => onNavigate({ page: 'home' })}
                className="px-5 min-h-[44px] text-sm font-medium text-[#242424] border border-[#E5E5E2] hover:border-[#242424] rounded-lg cursor-pointer"
              >
                Return Home
              </button>
            </div>
          </div>
        )}

        {/* BALLOT VOTING SCREEN */}
        {phase === 'voting' && portalState && (
          <div className="space-y-6">
            <div className="bg-white border border-[#E5E5E2] rounded-2xl p-5 sm:p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-[#25A937] uppercase tracking-wider">
                  {ELECTION_STATUS_LABELS[portalState.election.status]} · Official Secret Ballot
                </p>
                <span className="text-xs font-mono text-[#5C5C58] tabular-nums">
                  {selectedCount} of {ballot.length} selected
                </span>
              </div>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#242424]">
                VOTING
              </h1>
              <p className="text-sm font-medium text-[#242424]">{portalState.election.title}</p>
              <p className="text-sm text-[#5C5C58] leading-relaxed">
                Select one option per position. You will be asked to confirm each selection and
                review your full ballot before final submission. Your identity is never stored with
                your choices.
              </p>
              <div className="pt-1 space-y-1">
                <div className="w-full h-2 bg-[#F2F2EE] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#25A937] rounded-full transition-all duration-300"
                    style={{
                      width: `${ballot.length > 0 ? Math.round((selectedCount / ballot.length) * 100) : 0}%`,
                    }}
                  />
                </div>
                <p className="text-[11px] text-[#5C5C58]">
                  Ballot progress: {selectedCount} of {ballot.length} position
                  {ballot.length === 1 ? '' : 's'} completed
                </p>
              </div>
            </div>

            {ballot.map((pos) => {
              const sel = selections[pos.positionId];
              const isUncontested = pos.mode === 'uncontested' && pos.candidates.length === 1;
              return (
                <section
                  key={pos.positionId}
                  id={`pos-${pos.positionId}`}
                  className="bg-white border border-[#E5E5E2] rounded-2xl p-5 sm:p-6 space-y-4"
                >
                  <div className="border-b border-[#E5E5E2] pb-3 space-y-1">
                    <h2 className="text-lg font-bold uppercase tracking-wide text-[#242424]">
                      {pos.title}
                    </h2>
                    <p className="text-xs text-[#5C5C58]">
                      {isUncontested
                        ? 'Single candidate — choose YES to support or NO to reject. If NO wins, the position is declared unsuccessful.'
                        : 'Select one candidate for this position.'}
                    </p>
                  </div>

                  {isUncontested ? (
                    <div className="space-y-4">
                      {(() => {
                        const cand = pos.candidates[0];
                        return (
                          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                            <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-xl overflow-hidden border border-[#E5E5E2] shrink-0 bg-[#F7F7F5]">
                              <CandidatePortrait
                                name={cand.displayName}
                                departmentCode={cand.departmentCode}
                                photoUrl={cand.photoUrl}
                              />
                            </div>
                            <div className="min-w-0 flex-1 space-y-1">
                              <h3 className="text-lg font-bold text-[#242424] leading-snug">
                                {cand.displayName}
                              </h3>
                              <p className="text-sm text-[#5C5C58]">
                                {cand.departmentName}
                                {cand.academicLevel ? ` · ${cand.academicLevel} Level` : ''}
                              </p>
                            </div>
                          </div>
                        );
                      })()}

                      <div className="grid grid-cols-2 gap-3">
                        {(['yes', 'no'] as const).map((choice) => {
                          const picked = sel?.choiceType === choice;
                          const cand = pos.candidates[0];
                          return (
                            <button
                              key={choice}
                              type="button"
                              onClick={() =>
                                setPendingSelection({
                                  positionId: pos.positionId,
                                  positionTitle: pos.title,
                                  optionLabel: `${choice.toUpperCase()} — ${cand.displayName}`,
                                  selection: {
                                    positionId: pos.positionId,
                                    choiceType: choice,
                                    candidateId: cand.id,
                                  },
                                })
                              }
                              className={`min-h-[52px] px-4 text-sm font-bold uppercase tracking-wide rounded-xl border-2 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                                picked
                                  ? choice === 'yes'
                                    ? 'bg-[#25A937] border-[#25A937] text-white'
                                    : 'bg-[#242424] border-[#242424] text-white'
                                  : 'bg-white border-[#E5E5E2] text-[#242424] hover:border-[#242424]'
                              }`}
                            >
                              {picked && <Check className="w-4 h-4" />}
                              {choice}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {pos.candidates.map((cand) => {
                        const picked =
                          sel?.choiceType === 'candidate' && sel.candidateId === cand.id;
                        return (
                          <div
                            key={cand.id}
                            className={`flex flex-col sm:flex-row sm:items-center gap-4 p-3.5 rounded-xl border-2 transition-colors ${
                              picked
                                ? 'border-[#25A937] bg-[#EEF8F0]'
                                : 'border-[#E5E5E2] bg-white'
                            }`}
                          >
                            <div className="flex items-center gap-3.5 flex-1 min-w-0">
                              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden border border-[#E5E5E2] shrink-0 bg-[#F7F7F5]">
                                <CandidatePortrait
                                  name={cand.displayName}
                                  departmentCode={cand.departmentCode}
                                  photoUrl={cand.photoUrl}
                                />
                              </div>
                              <div className="min-w-0">
                                <h3 className="text-base font-bold text-[#242424] leading-snug">
                                  {cand.displayName}
                                </h3>
                                <p className="text-xs sm:text-sm text-[#5C5C58] mt-0.5">
                                  {cand.departmentName}
                                  {cand.academicLevel ? ` · ${cand.academicLevel}L` : ''}
                                </p>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                setPendingSelection({
                                  positionId: pos.positionId,
                                  positionTitle: pos.title,
                                  optionLabel: cand.displayName,
                                  selection: {
                                    positionId: pos.positionId,
                                    choiceType: 'candidate',
                                    candidateId: cand.id,
                                  },
                                })
                              }
                              className={`min-h-[48px] px-6 text-sm font-bold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                                picked
                                  ? 'bg-[#25A937] text-white'
                                  : 'bg-[#E7742B] hover:bg-[#CF621E] text-white'
                              }`}
                            >
                              {picked && <Check className="w-4 h-4" />}
                              {picked ? 'Selected' : 'Vote'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {pos.allowAbstention && (
                    <button
                      type="button"
                      onClick={() =>
                        setPendingSelection({
                          positionId: pos.positionId,
                          positionTitle: pos.title,
                          optionLabel: 'Abstain (No Selection)',
                          selection: {
                            positionId: pos.positionId,
                            choiceType: 'abstain',
                            candidateId: null,
                          },
                        })
                      }
                      className={`w-full min-h-[44px] px-4 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                        sel?.choiceType === 'abstain'
                          ? 'bg-[#242424] border-[#242424] text-white'
                          : 'bg-[#FAF9F6] border-[#E5E5E2] text-[#5C5C58] hover:border-[#242424] hover:text-[#242424]'
                      }`}
                    >
                      {sel?.choiceType === 'abstain'
                        ? 'Abstained for this position'
                        : 'Abstain from this position'}
                    </button>
                  )}
                </section>
              );
            })}

            {/* Unavailable (Zero-Candidate) Positions */}
            {unavailablePositions.map((pos) => (
              <section
                key={pos.positionId}
                className="bg-white/70 border border-[#E5E5E2] rounded-2xl p-5 space-y-1 opacity-80"
              >
                <h2 className="text-base font-bold uppercase tracking-wide text-[#5C5C58]">
                  {pos.title}
                </h2>
                <p className="text-xs text-[#5C5C58]">{pos.reason}</p>
              </section>
            ))}

            {/* Desktop & Mobile Sticky Bottom Action */}
            <div className="fixed bottom-0 inset-x-0 z-20 bg-white/95 backdrop-blur-sm border-t border-[#E5E5E2] p-3 sm:p-4 no-print">
              <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
                <p className="text-xs text-[#5C5C58] font-mono tabular-nums hidden sm:block">
                  {selectedCount}/{ballot.length} selected
                </p>
                <button
                  type="button"
                  onClick={handleProceedToReview}
                  className="w-full sm:w-auto sm:ml-auto px-7 min-h-[48px] text-sm font-bold text-white bg-[#242424] hover:bg-black rounded-xl cursor-pointer whitespace-nowrap"
                >
                  Review My Ballot
                </button>
              </div>
            </div>
          </div>
        )}

        {/* REVIEW SCREEN */}
        {phase === 'review' && portalState && (
          <div className="space-y-6">
            <div className="bg-white border border-[#E5E5E2] rounded-2xl p-5 sm:p-6 space-y-1.5">
              <p className="text-xs font-semibold text-[#E7742B] uppercase tracking-wider">
                Final Review
              </p>
              <h1 className="text-2xl font-bold text-[#242424]">Review Your Ballot</h1>
              <p className="text-sm text-[#5C5C58]">
                Check every choice carefully. You can go back to edit any position before
                submitting.
              </p>
            </div>

            <div className="bg-white border border-[#E5E5E2] rounded-2xl divide-y divide-[#E5E5E2] overflow-hidden">
              {ballot.map((pos) => (
                <div
                  key={pos.positionId}
                  className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold uppercase tracking-wide text-[#5C5C58]">
                      {pos.title}
                    </p>
                    <p className="text-base font-bold text-[#242424] mt-0.5">
                      {formatChoiceSummary(pos)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPhase('voting');
                      setTimeout(() => {
                        document
                          .getElementById(`pos-${pos.positionId}`)
                          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                      }, 50);
                    }}
                    className="self-start sm:self-center px-3.5 min-h-[40px] text-xs font-semibold text-[#E7742B] border border-[#E5E5E2] hover:border-[#E7742B] rounded-lg cursor-pointer shrink-0"
                  >
                    Edit
                  </button>
                </div>
              ))}
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-3 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setPhase('voting')}
                className="px-6 min-h-[48px] text-sm font-semibold text-[#242424] bg-white border border-[#E5E5E2] hover:border-[#242424] rounded-xl cursor-pointer"
              >
                Back to Ballot
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowFinalConfirm(true)}
                className="px-8 min-h-[50px] text-sm font-bold uppercase tracking-wide text-white bg-[#25A937] hover:bg-[#1E822C] rounded-xl cursor-pointer"
              >
                SUBMIT MY VOTE
              </button>
            </div>
          </div>
        )}

        {/* SUCCESS / IMMUTABLE RECEIPT */}
        {phase === 'receipt' && (
          <div className="bg-white border border-[#E5E5E2] rounded-2xl p-6 sm:p-10 text-center space-y-5">
            <div className="h-14 w-14 rounded-full bg-[#EEF8F0] text-[#25A937] flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div className="space-y-2 max-w-md mx-auto">
              <h1 className="text-2xl font-bold text-[#242424]">Your Vote Has Been Submitted</h1>
              <p className="text-sm text-[#5C5C58] leading-relaxed">
                Thank you for participating. Your ballot is recorded anonymously and cannot be
                modified or resubmitted.
              </p>
            </div>

            {receipt && (
              <div className="max-w-md mx-auto text-left bg-[#FAF9F6] border border-[#E5E5E2] rounded-xl p-5 space-y-2 text-xs font-mono">
                <div className="flex justify-between gap-2">
                  <span className="text-[#5C5C58]">Receipt Code</span>
                  <strong className="text-[#242424] select-all">{receipt.receiptCode}</strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#5C5C58]">Election</span>
                  <span className="text-[#242424] text-right font-sans font-medium">
                    {receipt.electionTitle}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#5C5C58]">Recorded</span>
                  <span className="text-[#242424] tabular-nums">{formatDateTime(receipt.votedAt)}</span>
                </div>
                <p className="pt-2 border-t border-[#E5E5E2] text-[11px] font-sans text-[#5C5C58]">
                  This receipt proves your ballot was accepted without revealing your identity or
                  candidate selections.
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="px-5 min-h-[44px] text-sm font-semibold text-[#242424] border border-[#E5E5E2] hover:border-[#242424] rounded-lg inline-flex items-center gap-2 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                Print Receipt
              </button>
              <button
                type="button"
                onClick={() => onNavigate({ page: 'portal-student' })}
                className="px-5 min-h-[44px] text-sm font-medium text-[#5C5C58] hover:text-[#242424] cursor-pointer"
              >
                Back to Dashboard
              </button>
            </div>
          </div>
        )}

        {/* LIVE VOTING RESULTS (visible to authenticated students while voting is open or published) */}
        {portalState &&
          (portalState.election.status === 'voting_open' ||
            portalState.election.status === 'published') && (
            <div className="pt-4 border-t border-[#E5E5E2]">
              <LiveResultsBarGraphs
                electionId={portalState.election.id}
                mode="student"
                refreshKey={resultsRefreshKey}
                compact
              />
            </div>
          )}
      </main>

      {/* FIRST CONFIRMATION DIALOG (Selection) */}
      {pendingSelection && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/50"
          role="dialog"
          aria-modal="true"
          aria-labelledby="selection-confirm-title"
        >
          <div className="w-full max-w-md bg-white border border-[#E5E5E2] rounded-2xl p-6 space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <h3 id="selection-confirm-title" className="text-base font-bold text-[#242424]">
                Confirm Selection
              </h3>
              <button
                type="button"
                aria-label="Cancel"
                onClick={() => setPendingSelection(null)}
                className="p-1 text-[#5C5C58] hover:text-[#242424] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-[#242424] leading-relaxed">
              Are you sure you want to select this option for this position?
            </p>
            <div className="p-3.5 bg-[#FAF9F6] border border-[#E5E5E2] rounded-xl text-sm">
              <p className="text-xs font-bold uppercase tracking-wide text-[#5C5C58]">
                {pendingSelection.positionTitle}
              </p>
              <p className="font-bold text-[#242424] mt-0.5">{pendingSelection.optionLabel}</p>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setPendingSelection(null)}
                className="px-5 min-h-[46px] text-sm font-medium text-[#242424] bg-white border border-[#E5E5E2] hover:border-[#242424] rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmPendingSelection}
                className="px-6 min-h-[46px] text-sm font-bold text-white bg-[#25A937] hover:bg-[#1E822C] rounded-xl cursor-pointer"
              >
                Confirm selection
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SECOND CONFIRMATION DIALOG (Final Submission) */}
      {showFinalConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/50"
          role="dialog"
          aria-modal="true"
          aria-labelledby="final-confirm-title"
        >
          <div className="w-full max-w-md bg-white border border-[#E5E5E2] rounded-2xl p-6 space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <h3 id="final-confirm-title" className="text-base font-bold text-[#242424]">
                Confirm Final Submission
              </h3>
              <button
                type="button"
                aria-label="Go Back"
                disabled={submitting}
                onClick={() => setShowFinalConfirm(false)}
                className="p-1 text-[#5C5C58] hover:text-[#242424] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-[#242424] leading-relaxed">
              Are you sure you want to submit your ballot? Once submitted, your choices cannot be
              changed.
            </p>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowFinalConfirm(false)}
                className="px-5 min-h-[46px] text-sm font-medium text-[#242424] bg-white border border-[#E5E5E2] hover:border-[#242424] rounded-xl cursor-pointer"
              >
                Go Back
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleFinalSubmit()}
                className="px-6 min-h-[46px] text-sm font-bold text-white bg-[#25A937] hover:bg-[#1E822C] rounded-xl cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Submitting…' : 'Confirm and Submit'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
