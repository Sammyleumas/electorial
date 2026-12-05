import {
  Camera,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Lock,
  LogOut,
  Printer,
  ShieldCheck,
  Vote,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CandidatePortrait, NuesaLogo, StatusText } from '../components/Brand.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { apiFetch, formatDateTime, getBrowserDeviceFingerprint } from '../lib/api.ts';
import {
  ELECTION_STATUS_LABELS,
  type AccreditationStatus,
  type AuthSessionUser,
  type BallotChoiceType,
  type BallotPositionItem,
  type BallotSelectionInput,
  type Election,
  type NotificationItem,
  type StudentRecord,
  type VotingReceipt,
} from '../shared/types.ts';

interface StudentStateResponse {
  student: StudentRecord;
  election: Election;
  serverTimeIso: string;
  accreditation: {
    status: AccreditationStatus;
    ndpaConsentAccepted: boolean;
    verificationMethod: string | null;
    accreditedAt: string | null;
    biometricEnrolled: boolean;
    biometricProvider: string;
    biometricRetentionExpiresAt: string | null;
  };
  device: {
    registered: boolean;
    deviceLabel: string | null;
    registeredAt: string | null;
  };
  votingCredential: {
    issued: boolean;
    issuedAt: string | null;
    isLocked: boolean;
    lockedUntilIso: string | null;
    failedAttempts: number;
  };
  voting: {
    canVote: boolean;
    ballotUnlocked: boolean;
    manualBiometricOverride: boolean;
    hasVoted: boolean;
    receipt: VotingReceipt | null;
  };
}

function LiveCameraCapture({
  label,
  captureToken,
  onCapture,
}: {
  label: string;
  captureToken: string;
  onCapture: (token: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraNotice, setCameraNotice] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    const stream = videoRef.current?.srcObject as MediaStream | null;
    stream?.getTracks().forEach((t) => t.stop());
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraActive(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const startCamera = async () => {
    setCameraNotice(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraNotice('Browser camera API unavailable; use the sandbox liveness token button below.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setCameraActive(true);
    } catch {
      setCameraNotice(
        'Camera permission denied or no webcam found. For testing, capture a sandbox liveness token below or request Manual Recovery from a Technical Officer.'
      );
    }
  };

  return (
    <div className="border border-[#E5E5E2] rounded-lg p-5 bg-[#F7F7F5] space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-[#242424]">{label}</p>
          <p className="text-xs text-[#5C5C58]">
            Routed via specialist biometric provider interface (never simple pixel comparison).
          </p>
        </div>
        {captureToken && !captureToken.startsWith('FAIL') && (
          <StatusText tone="success" label="Liveness Captured" />
        )}
      </div>

      {cameraActive && (
        <div className="overflow-hidden rounded-md border border-[#E5E5E2] bg-black max-w-xs aspect-[4/3]">
          <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
        </div>
      )}

      {cameraNotice && <p className="text-xs text-[#92400E]">{cameraNotice}</p>}

      <div className="flex flex-wrap items-center gap-2.5">
        {!cameraActive ? (
          <button
            type="button"
            onClick={startCamera}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white border border-[#E5E5E2] hover:border-[#242424] rounded-md cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" />
            Open Camera Preview
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              onCapture(`LIVE_CAM_${Date.now()}`);
              stopCamera();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#25A937] hover:bg-[#1E8A2D] rounded-md cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            Capture Live Frame
          </button>
        )}

        <button
          type="button"
          onClick={() => onCapture(`LIVE_SANDBOX_${Date.now()}`)}
          className="px-3.5 py-2 text-xs font-semibold text-white bg-[#242424] hover:bg-black rounded-md cursor-pointer"
        >
          Complete Sandbox Liveness Check
        </button>

        <button
          type="button"
          onClick={() => onCapture('FAIL_SIMULATED_LIVENESS')}
          className="px-3 py-2 text-xs text-[#5C5C58] hover:text-[#B91C1C] underline cursor-pointer"
        >
          Simulate Failed Check
        </button>
      </div>

      {captureToken && (
        <p className="font-mono text-[11px] text-[#5C5C58]">
          Session capture token: <span className="text-[#242424]">{captureToken}</span>
        </p>
      )}
    </div>
  );
}

export function StudentPortal({
  user,
  onLogout,
  onNavigate,
}: {
  user: AuthSessionUser;
  onLogout: () => void;
  onNavigate: (next: AppRoute) => void;
}) {
  const [tab, setTab] = useState<'overview' | 'accreditation' | 'ballot' | 'receipt'>('overview');
  const [state, setState] = useState<StudentStateResponse | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Accreditation state
  const [ndpaConsent, setNdpaConsent] = useState(false);
  const [enrollToken, setEnrollToken] = useState('');
  const [issuedCode, setIssuedCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [accrediting, setAccrediting] = useState(false);

  // Voting day authentication & ballot state
  const [votingCodeInput, setVotingCodeInput] = useState('');
  const [verifyToken, setVerifyToken] = useState('');
  const [authenticatingVote, setAuthenticatingVote] = useState(false);
  const [authWarnings, setAuthWarnings] = useState<string[]>([]);
  const [ballot, setBallot] = useState<BallotPositionItem[]>([]);
  const [selections, setSelections] = useState<Record<string, BallotSelectionInput>>({});
  const [reviewMode, setReviewMode] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string>('');
  const [submittingBallot, setSubmittingBallot] = useState(false);
  const [receipt, setReceipt] = useState<VotingReceipt | null>(null);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const [s, n] = await Promise.all([
        apiFetch<StudentStateResponse>('/api/student/state'),
        apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
      ]);
      setState(s);
      setNotifications(n.notifications);
      if (s.voting.receipt) {
        setReceipt(s.voting.receipt);
      }
      if (s.voting.ballotUnlocked && !s.voting.hasVoted) {
        const b = await apiFetch<{ ballot: BallotPositionItem[] }>(
          `/api/student/voting/ballot?electionId=${encodeURIComponent(s.election.id)}`
        );
        setBallot(b.ballot);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load student portal.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState]);

  const handleCompleteAccreditation = async () => {
    if (!state) return;
    setError(null);
    setAccrediting(true);
    try {
      const res = await apiFetch<{
        votingAccessCode: string;
        message: string;
      }>('/api/student/accreditation/complete', {
        method: 'POST',
        body: {
          electionId: state.election.id,
          ndpaConsentAccepted: ndpaConsent,
          livenessCaptureToken: enrollToken,
          deviceLabel: navigator.platform || 'Web Browser',
          deviceFingerprint: getBrowserDeviceFingerprint(),
        },
      });
      setIssuedCode(res.votingAccessCode);
      setVotingCodeInput(res.votingAccessCode);
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Accreditation failed.');
    } finally {
      setAccrediting(false);
    }
  };

  const handleUnlockBallot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!state) return;
    setError(null);
    setAuthenticatingVote(true);
    try {
      const res = await apiFetch<{
        unlocked: boolean;
        ballot: BallotPositionItem[];
        warnings: string[];
      }>('/api/student/voting/authenticate', {
        method: 'POST',
        body: {
          electionId: state.election.id,
          votingCode: votingCodeInput,
          livenessCaptureToken: state.voting.manualBiometricOverride
            ? 'MANUAL_RECOVERY_OVERRIDE'
            : verifyToken,
          deviceFingerprint: getBrowserDeviceFingerprint(),
        },
      });
      setBallot(res.ballot);
      setAuthWarnings(res.warnings);
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Voting authentication failed.');
    } finally {
      setAuthenticatingVote(false);
    }
  };

  const setChoice = (positionId: string, candidateId: string | null, choiceType: BallotChoiceType) => {
    setSelections((prev) => ({
      ...prev,
      [positionId]: { positionId, candidateId, choiceType },
    }));
  };

  const allPositionsSelected = ballot.length > 0 && ballot.every((p) => Boolean(selections[p.positionId]));

  const enterReview = () => {
    if (!allPositionsSelected) {
      setError('Please make a selection for every position before reviewing your ballot.');
      return;
    }
    setError(null);
    if (!idempotencyKey) {
      setIdempotencyKey(`ballot_${crypto.randomUUID()}`);
    }
    setReviewMode(true);
  };

  const handleSubmitBallot = async () => {
    if (!state) return;
    setError(null);
    setSubmittingBallot(true);
    try {
      const key = idempotencyKey || `ballot_${crypto.randomUUID()}`;
      const res = await apiFetch<{ receipt: VotingReceipt }>('/api/student/voting/submit', {
        method: 'POST',
        body: {
          electionId: state.election.id,
          idempotencyKey: key,
          selections: ballot.map((p) => selections[p.positionId]),
        },
      });
      setReceipt(res.receipt);
      setBallot([]);
      setSelections({});
      setReviewMode(false);
      setTab('receipt');
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit ballot.');
    } finally {
      setSubmittingBallot(false);
    }
  };

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2500);
    } catch {
      // Clipboard blocked in some iframes
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F7F5] text-[#242424]">
      {/* Portal Top Bar */}
      <header className="bg-white border-b border-[#E5E5E2] no-print">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => onNavigate({ page: 'home' })}
              className="flex items-center gap-2 shrink-0 cursor-pointer"
            >
              <NuesaLogo size={30} />
              <span className="font-display font-bold text-base text-[#242424]">DEPT-VOTE</span>
            </button>
            <span className="text-[#E5E5E2] hidden sm:inline">/</span>
            <span className="text-xs sm:text-sm font-medium text-[#5C5C58] truncate hidden sm:inline">
              Voter Portal
            </span>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate({ page: 'candidates' })}
              className="text-xs font-medium text-[#5C5C58] hover:text-[#242424] hidden md:inline cursor-pointer"
            >
              Candidates Directory
            </button>
            <span className="font-mono text-xs text-[#242424] hidden sm:inline">
              {user.matricNumber}
            </span>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-1.5 p-1 bg-white border border-[#E5E5E2] rounded-lg w-fit no-print">
          {[
            ['overview', 'Status & Overview'],
            ['accreditation', 'Accreditation'],
            ['ballot', 'Ballot Booth'],
            ['receipt', 'Receipt & Notices'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setError(null);
                setTab(key as typeof tab);
              }}
              className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                tab === key
                  ? 'bg-[#242424] text-white font-semibold'
                  : 'text-[#5C5C58] hover:text-[#242424]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {error && (
          <div className="p-4 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-lg no-print">
            {error}
          </div>
        )}

        {loading || !state ? (
          <div className="p-10 bg-white border border-[#E5E5E2] rounded-lg text-sm text-[#5C5C58]">
            Loading your verified voter record…
          </div>
        ) : (
          <>
            {/* TAB 1: OVERVIEW */}
            {tab === 'overview' && (
              <div className="space-y-6">
                <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 sm:p-8">
                  <p className="text-xs text-[#5C5C58]">
                    {state.election.title} ·{' '}
                    <StatusText tone="accent" label={ELECTION_STATUS_LABELS[state.election.status]} />
                  </p>
                  <h1 className="mt-1.5 text-2xl sm:text-3xl font-bold text-[#242424]">
                    {state.student.fullName}
                  </h1>
                  <p className="mt-1 text-sm text-[#5C5C58]">
                    <span className="font-mono">{state.student.matricNumber}</span> · {state.student.departmentName} ·{' '}
                    <span className="font-mono">{state.student.academicLevel}L</span>
                  </p>

                  <div className="mt-6 pt-6 border-t border-[#E5E5E2] grid grid-cols-1 sm:grid-cols-3 gap-6">
                    <div>
                      <p className="text-xs text-[#5C5C58]">Register Eligibility</p>
                      <p className="mt-1 text-sm">
                        <StatusText tone="success" label="Verified Eligible" />
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-[#5C5C58]">Accreditation Status</p>
                      <p className="mt-1 text-sm">
                        {state.accreditation.status === 'accredited' ? (
                          <StatusText tone="success" label="Accredited" />
                        ) : (
                          <StatusText tone="warning" label={state.accreditation.status.replace(/_/g, ' ')} />
                        )}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-[#5C5C58]">Voting Status</p>
                      <p className="mt-1 text-sm">
                        {state.voting.hasVoted ? (
                          <StatusText tone="success" label="Ballot Cast & Sealed" />
                        ) : state.accreditation.status === 'accredited' ? (
                          <StatusText tone="accent" label="Ready for Voting Day" />
                        ) : (
                          <StatusText tone="neutral" label="Complete Accreditation First" />
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="mt-6 flex flex-wrap gap-3">
                    {state.accreditation.status !== 'accredited' && (
                      <button
                        type="button"
                        onClick={() => setTab('accreditation')}
                        className="px-4 py-2.5 text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-md cursor-pointer"
                      >
                        Start Voter Accreditation
                      </button>
                    )}
                    {state.accreditation.status === 'accredited' && !state.voting.hasVoted && (
                      <button
                        type="button"
                        onClick={() => setTab('ballot')}
                        className="px-4 py-2.5 text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-md cursor-pointer"
                      >
                        Go to Ballot Booth
                      </button>
                    )}
                    {state.voting.hasVoted && (
                      <button
                        type="button"
                        onClick={() => setTab('receipt')}
                        className="px-4 py-2.5 text-sm font-semibold text-white bg-[#25A937] hover:bg-[#1E8A2D] rounded-md cursor-pointer"
                      >
                        View Voting Receipt
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onNavigate({ page: 'student-verification' })}
                      className="px-4 py-2.5 text-sm font-semibold text-white bg-[#242424] hover:bg-black rounded-md cursor-pointer"
                    >
                      Facial Verification &amp; Credentials
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate({ page: 'vote-authenticate' })}
                      className="px-4 py-2.5 text-sm font-medium border border-[#E7742B] text-[#C85A17] hover:bg-[#FFF7F2] rounded-md cursor-pointer"
                    >
                      Election-Day Auth Gate
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate({ page: 'candidates' })}
                      className="px-4 py-2.5 text-sm font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
                    >
                      Review Candidates
                    </button>
                  </div>
                </div>

                <div className="bg-white border border-[#E5E5E2] rounded-lg p-6">
                  <h2 className="text-base font-bold text-[#242424]">Election Window & Security Summary</h2>
                  <dl className="mt-4 divide-y divide-[#E5E5E2] text-sm">
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-[#5C5C58]">Trusted Server Time</dt>
                      <dd className="font-mono text-xs tabular-nums">{formatDateTime(state.serverTimeIso)}</dd>
                    </div>
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-[#5C5C58]">Accreditation Closes</dt>
                      <dd className="font-mono text-xs tabular-nums">{formatDateTime(state.election.accreditationClosesAt)}</dd>
                    </div>
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-[#5C5C58]">Voting Access Code</dt>
                      <dd className="text-xs">
                        {state.votingCredential.issued ? 'Issued (stored as scrypt hash only)' : 'Not yet issued'}
                      </dd>
                    </div>
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-[#5C5C58]">Registered Device</dt>
                      <dd className="text-xs">
                        {state.device.registered ? `${state.device.deviceLabel} (bound)` : 'Pending accreditation'}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>
            )}

            {/* TAB 2: ACCREDITATION */}
            {tab === 'accreditation' && (
              <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 sm:p-8 space-y-6">
                <div className="border-b border-[#E5E5E2] pb-4">
                  <h1 className="text-2xl font-bold text-[#242424]">Voter Accreditation & Facial Enrollment</h1>
                  <p className="mt-1 text-sm text-[#5C5C58]">
                    Accreditation closes on{' '}
                    <span className="font-mono text-xs text-[#242424]">
                      {formatDateTime(state.election.accreditationClosesAt)}
                    </span>
                    . New voting codes cannot be generated after close.
                  </p>
                </div>

                {issuedCode && (
                  <div className="p-6 border border-[#25A937] bg-[#F0FDF4] rounded-lg space-y-3">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#1E822C]">
                      <KeyRound className="w-4 h-4" />
                      Your Unique Voting Access Code (Displayed Once)
                    </div>
                    <p className="text-xs text-[#242424] leading-relaxed">
                      Save this code securely before leaving this screen. DEPT-VOTE stores only a salted cryptographic hash and cannot display the plaintext code again.
                    </p>
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <code className="px-4 py-2.5 bg-white border border-[#25A937]/40 rounded-md font-mono text-lg font-bold tracking-widest text-[#242424]">
                        {issuedCode}
                      </code>
                      <button
                        type="button"
                        onClick={() => copyCode(issuedCode)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#242424] text-white rounded-md cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        {copiedCode ? 'Copied' : 'Copy Code'}
                      </button>
                    </div>
                  </div>
                )}

                {state.accreditation.status === 'accredited' ? (
                  <div className="p-5 bg-[#F7F7F5] border border-[#E5E5E2] rounded-lg space-y-2">
                    <p className="text-sm font-semibold text-[#1E822C] flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4" />
                      Accreditation Completed
                    </p>
                    <p className="text-xs text-[#5C5C58]">
                      Accredited on {formatDateTime(state.accreditation.accreditedAt)} via{' '}
                      <span className="font-mono">{state.accreditation.biometricProvider}</span>. Duplicate accreditation is blocked for this election. If you misplaced your voting code, request an audited replacement from a Registration Officer.
                    </p>
                    <p className="text-xs text-[#5C5C58]">
                      Scheduled NDPA biometric reference deletion:{' '}
                      <span className="font-mono">
                        {formatDateTime(state.accreditation.biometricRetentionExpiresAt)}
                      </span>
                    </p>
                  </div>
                ) : state.election.status !== 'accreditation_open' ? (
                  <div className="p-6 bg-[#F7F7F5] border border-[#E5E5E2] rounded-lg text-sm text-[#5C5C58] flex items-center gap-3">
                    <Lock className="w-5 h-5 shrink-0" />
                    Accreditation is currently closed ({ELECTION_STATUS_LABELS[state.election.status]}).
                  </div>
                ) : (
                  <div className="space-y-6">
                    {/* Step 1: Register Check */}
                    <div className="p-4 border border-[#E5E5E2] rounded-lg flex items-center justify-between gap-4">
                      <div>
                        <p className="text-xs text-[#5C5C58]">01. Official Register Verification</p>
                        <p className="text-sm font-semibold text-[#242424] mt-0.5">
                          {state.student.fullName} · <span className="font-mono">{state.student.matricNumber}</span>
                        </p>
                      </div>
                      <StatusText tone="success" label="Matched" />
                    </div>

                    {/* Step 2: NDPA Consent */}
                    <div className="p-5 border border-[#E5E5E2] rounded-lg space-y-3">
                      <p className="text-sm font-semibold text-[#242424]">
                        02. Biometric Privacy Notice & Explicit Consent (NDPA)
                      </p>
                      <p className="text-xs text-[#5C5C58] leading-relaxed">
                        Your live facial check is used strictly to verify identity and prevent impersonation during accreditation and voting. Only an opaque provider reference token is stored—never alongside ballot selections. Enrolled references are scheduled for deletion{' '}
                        <strong className="text-[#242424]">
                          {state.election.settings.biometricRetentionDays} days
                        </strong>{' '}
                        after accreditation.
                      </p>
                      <label className="flex items-start gap-2.5 text-xs text-[#242424] cursor-pointer pt-1">
                        <input
                          type="checkbox"
                          checked={ndpaConsent}
                          onChange={(e) => setNdpaConsent(e.target.checked)}
                          className="mt-0.5 accent-[#E7742B]"
                        />
                        <span>
                          I give explicit consent for facial liveness enrollment for the{' '}
                          {state.election.title} in accordance with the privacy notice.
                        </span>
                      </label>
                    </div>

                    {/* Step 3: Live Facial Enrollment */}
                    <LiveCameraCapture
                      label="03. Facial Enrollment & Liveness Verification"
                      captureToken={enrollToken}
                      onCapture={setEnrollToken}
                    />

                    <button
                      type="button"
                      disabled={accrediting || !ndpaConsent || !enrollToken}
                      onClick={handleCompleteAccreditation}
                      className="px-6 py-3 text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] disabled:opacity-50 rounded-md cursor-pointer"
                    >
                      {accrediting ? 'Enrolling & Generating Secure Code…' : 'Complete Accreditation & Issue Voting Code'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: DISTRACTION-FREE BALLOT BOOTH */}
            {tab === 'ballot' && (
              <div className="space-y-6">
                {state.voting.hasVoted ? (
                  <div className="bg-white border border-[#25A937] rounded-lg p-8 text-center space-y-3">
                    <CheckCircle2 className="w-8 h-8 text-[#25A937] mx-auto" />
                    <h1 className="text-xl font-bold text-[#242424]">Your Ballot Has Been Recorded</h1>
                    <p className="text-sm text-[#5C5C58]">
                      Each accredited student may vote once. Your accepted ballot is immutable and detached from your identity.
                    </p>
                    <button
                      type="button"
                      onClick={() => setTab('receipt')}
                      className="px-4 py-2 text-sm font-semibold text-white bg-[#242424] rounded-md cursor-pointer"
                    >
                      Open Confirmation Receipt
                    </button>
                  </div>
                ) : state.election.status !== 'voting_open' ? (
                  <div className="bg-white border border-[#E5E5E2] rounded-lg p-8 text-center space-y-2">
                    <Lock className="w-7 h-7 text-[#5C5C58] mx-auto" />
                    <h1 className="text-lg font-bold text-[#242424]">Ballot Booth Not Open Yet</h1>
                    <p className="text-sm text-[#5C5C58]">
                      Current election phase:{' '}
                      <strong className="text-[#242424]">{ELECTION_STATUS_LABELS[state.election.status]}</strong>.
                      The Election Chairperson opens the ballot booth after locking the final candidate list.
                    </p>
                  </div>
                ) : state.accreditation.status !== 'accredited' ? (
                  <div className="bg-white border border-[#E5E5E2] rounded-lg p-8 text-center space-y-3">
                    <h1 className="text-lg font-bold text-[#242424]">Accreditation Required</h1>
                    <p className="text-sm text-[#5C5C58]">
                      You must hold an active Accredited status and a unique voting access code to unlock the ballot.
                    </p>
                  </div>
                ) : ballot.length === 0 ? (
                  /* Voting-Day Authentication Gate */
                  <form
                    onSubmit={handleUnlockBallot}
                    className="bg-white border border-[#E5E5E2] rounded-lg p-6 sm:p-8 space-y-6 max-w-2xl mx-auto"
                  >
                    <div>
                      <h1 className="text-2xl font-bold text-[#242424]">Voting-Day Authentication</h1>
                      <p className="mt-1 text-sm text-[#5C5C58]">
                        Enter your personal voting access code and complete a live facial check to open your official ballot.
                      </p>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#242424] mb-1.5">
                        Unique Voting Access Code
                      </label>
                      <input
                        required
                        value={votingCodeInput}
                        onChange={(e) => setVotingCodeInput(e.target.value.toUpperCase())}
                        placeholder="XXXX-XXXX-XXXX"
                        className="w-full px-3.5 py-2.5 text-base font-mono tracking-widest uppercase border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
                      />
                      <p className="mt-1 text-xs text-[#5C5C58]">
                        Rate-limited to {state.election.settings.maxCodeAttempts} failed attempts before temporary lockout.
                      </p>
                    </div>

                    {state.voting.manualBiometricOverride ? (
                      <div className="p-4 bg-[#F0FDF4] border border-[#25A937]/40 rounded-md text-xs text-[#1E822C]">
                        Manual Identity Recovery has been authorized and audited for your account by a Technical Officer.
                      </div>
                    ) : (
                      <LiveCameraCapture
                        label="Live Facial Verification"
                        captureToken={verifyToken}
                        onCapture={setVerifyToken}
                      />
                    )}

                    <button
                      type="submit"
                      disabled={
                        authenticatingVote ||
                        !votingCodeInput.trim() ||
                        (!state.voting.manualBiometricOverride && !verifyToken)
                      }
                      className="w-full py-3 px-5 text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] disabled:opacity-50 rounded-md inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Vote className="w-4 h-4" />
                      {authenticatingVote ? 'Verifying Credentials…' : 'Verify & Open Official Ballot'}
                    </button>
                  </form>
                ) : reviewMode ? (
                  /* Ballot Review Screen before atomic commit */
                  <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 sm:p-8 space-y-6 max-w-3xl mx-auto">
                    <div className="border-b border-[#E5E5E2] pb-4">
                      <p className="text-xs font-semibold text-[#C85A17]">Final Step · Verify Before Submitting</p>
                      <h1 className="mt-1 text-2xl font-bold text-[#242424]">Review Your Ballot Selections</h1>
                      <p className="mt-1 text-sm text-[#5C5C58]">
                        Once submitted, your ballot becomes immutable and cannot be edited or viewed again. Your confirmation receipt will not reveal these selections.
                      </p>
                    </div>

                    <dl className="divide-y divide-[#E5E5E2]">
                      {ballot.map((pos) => {
                        const sel = selections[pos.positionId];
                        let label = 'Not selected';
                        if (sel?.choiceType === 'abstain') label = 'ABSTAIN (counted separately)';
                        else if (sel?.choiceType === 'yes')
                          label = `YES — Accept ${pos.candidates[0].displayName}`;
                        else if (sel?.choiceType === 'no')
                          label = `NO — Reject ${pos.candidates[0].displayName}`;
                        else if (sel?.choiceType === 'candidate') {
                          const c = pos.candidates.find((x) => x.id === sel.candidateId);
                          label = c ? `${c.displayName} (${c.departmentCode})` : 'Unknown';
                        }
                        return (
                          <div key={pos.positionId} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <dt className="text-sm font-medium text-[#5C5C58]">{pos.title}</dt>
                            <dd className="text-sm font-bold text-[#242424]">{label}</dd>
                          </div>
                        );
                      })}
                    </dl>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-4 border-t border-[#E5E5E2]">
                      <button
                        type="button"
                        disabled={submittingBallot}
                        onClick={() => setReviewMode(false)}
                        className="px-5 py-2.5 text-sm font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
                      >
                        ← Change Selections
                      </button>
                      <button
                        type="button"
                        disabled={submittingBallot}
                        onClick={handleSubmitBallot}
                        className="px-6 py-3 text-sm font-semibold text-white bg-[#25A937] hover:bg-[#1E8A2D] disabled:opacity-60 rounded-md cursor-pointer"
                      >
                        {submittingBallot ? 'Sealing Anonymous Ballot…' : 'Confirm & Submit Final Ballot'}
                      </button>
                    </div>
                  </div>
                ) : (
                  /* Unified Auto-Typed Ballot Canvas */
                  <div className="space-y-6 max-w-3xl mx-auto">
                    <div className="bg-white border border-[#E5E5E2] rounded-lg p-6">
                      <div className="flex items-center justify-between gap-2">
                        <h1 className="text-xl sm:text-2xl font-bold text-[#242424]">Official Ballot</h1>
                        <span className="font-mono text-xs text-[#5C5C58] tabular-nums">
                          {Object.keys(selections).length} / {ballot.length} completed
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#5C5C58]">
                        Positions with zero approved candidates are automatically omitted. Single-candidate positions present YES / NO choices.
                      </p>
                      {authWarnings.map((w, i) => (
                        <p key={i} className="mt-2 text-xs text-[#92400E]">{w}</p>
                      ))}
                    </div>

                    {ballot.map((pos, idx) => {
                      const current = selections[pos.positionId];
                      return (
                        <section
                          key={pos.positionId}
                          className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-4"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1 border-b border-[#E5E5E2] pb-3">
                            <h2 className="text-lg font-bold text-[#242424]">
                              <span className="font-mono text-sm text-[#E7742B] mr-2 tabular-nums">
                                {String(idx + 1).padStart(2, '0')}.
                              </span>
                              {pos.title}
                            </h2>
                            <span className="text-xs text-[#5C5C58]">
                              {pos.mode === 'uncontested'
                                ? 'Uncontested · Vote YES or NO'
                                : 'Contested · Select exactly one'}
                            </span>
                          </div>

                          {pos.mode === 'uncontested' ? (
                            <div className="space-y-4">
                              <div className="flex items-center gap-4">
                                <div className="w-16 shrink-0 rounded-md overflow-hidden border border-[#E5E5E2]">
                                  <CandidatePortrait
                                    name={pos.candidates[0].displayName}
                                    departmentCode={pos.candidates[0].departmentCode}
                                    photoUrl={pos.candidates[0].photoUrl}
                                    aspect="square"
                                  />
                                </div>
                                <div>
                                  <p className="text-base font-bold text-[#242424]">
                                    {pos.candidates[0].displayName}
                                  </p>
                                  <p className="text-xs text-[#5C5C58]">
                                    {pos.candidates[0].departmentName}
                                    {pos.candidates[0].academicLevel ? ` · ${pos.candidates[0].academicLevel}L` : ''}
                                  </p>
                                  <p className="text-[11px] text-[#5C5C58] mt-1">
                                    Elected only when YES votes exceed NO votes (a tie does not elect).
                                  </p>
                                </div>
                              </div>

                              <div className="grid grid-cols-2 gap-3">
                                <button
                                  type="button"
                                  onClick={() => setChoice(pos.positionId, pos.candidates[0].id, 'yes')}
                                  className={`py-3.5 px-4 rounded-md border text-sm font-semibold transition-colors cursor-pointer ${
                                    current?.choiceType === 'yes'
                                      ? 'border-[#25A937] bg-[#F0FDF4] text-[#1E822C]'
                                      : 'border-[#E5E5E2] bg-white text-[#242424] hover:border-[#242424]'
                                  }`}
                                >
                                  YES — Accept
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setChoice(pos.positionId, pos.candidates[0].id, 'no')}
                                  className={`py-3.5 px-4 rounded-md border text-sm font-semibold transition-colors cursor-pointer ${
                                    current?.choiceType === 'no'
                                      ? 'border-[#B91C1C] bg-[#FEF2F2] text-[#B91C1C]'
                                      : 'border-[#E5E5E2] bg-white text-[#242424] hover:border-[#242424]'
                                  }`}
                                >
                                  NO — Reject
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-2.5">
                              {pos.candidates.map((cand) => {
                                const selected =
                                  current?.choiceType === 'candidate' && current.candidateId === cand.id;
                                return (
                                  <button
                                    key={cand.id}
                                    type="button"
                                    onClick={() => setChoice(pos.positionId, cand.id, 'candidate')}
                                    className={`w-full text-left p-3.5 rounded-md border flex items-center justify-between gap-4 transition-colors cursor-pointer ${
                                      selected
                                        ? 'border-[#E7742B] bg-[#FFF7F2]'
                                        : 'border-[#E5E5E2] bg-white hover:border-[#242424]'
                                    }`}
                                  >
                                    <div className="flex items-center gap-3.5 min-w-0">
                                      <div className="w-12 shrink-0 rounded overflow-hidden border border-[#E5E5E2]">
                                        <CandidatePortrait
                                          name={cand.displayName}
                                          departmentCode={cand.departmentCode}
                                          photoUrl={cand.photoUrl}
                                          aspect="square"
                                        />
                                      </div>
                                      <div className="min-w-0">
                                        <p className="text-sm font-bold text-[#242424] truncate">
                                          {cand.displayName}
                                        </p>
                                        <p className="text-xs text-[#5C5C58]">
                                          {cand.departmentName}
                                          {cand.academicLevel ? ` · ${cand.academicLevel}L` : ''}
                                        </p>
                                      </div>
                                    </div>
                                    <span
                                      className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                        selected ? 'border-[#E7742B] bg-[#E7742B]' : 'border-[#C7C7C2]'
                                      }`}
                                    >
                                      {selected && <Check className="w-3 h-3 text-white" />}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {pos.allowAbstention && (
                            <button
                              type="button"
                              onClick={() => setChoice(pos.positionId, null, 'abstain')}
                              className={`w-full py-2.5 px-4 rounded-md border text-xs font-medium transition-colors cursor-pointer ${
                                current?.choiceType === 'abstain'
                                  ? 'border-[#242424] bg-[#F7F7F5] text-[#242424] font-semibold'
                                  : 'border-dashed border-[#D4D4CE] text-[#5C5C58] hover:border-[#242424]'
                              }`}
                            >
                              Abstain on {pos.title} (counted separately)
                            </button>
                          )}
                        </section>
                      );
                    })}

                    <div className="bg-white border border-[#E5E5E2] rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <p className="text-xs text-[#5C5C58]">
                        {allPositionsSelected
                          ? 'All ballot positions completed. Proceed to review screen.'
                          : `Complete ${ballot.length - Object.keys(selections).length} remaining position(s).`}
                      </p>
                      <button
                        type="button"
                        disabled={!allPositionsSelected}
                        onClick={enterReview}
                        className="px-6 py-3 text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] disabled:opacity-50 rounded-md cursor-pointer"
                      >
                        Review Ballot →
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: NON-REVEALING RECEIPT & NOTIFICATIONS */}
            {tab === 'receipt' && (
              <div className="space-y-6">
                {receipt ? (
                  <div className="bg-white border border-[#25A937] rounded-lg p-8 max-w-xl mx-auto space-y-6">
                    <div className="flex items-center justify-between gap-4 border-b border-[#E5E5E2] pb-5">
                      <div className="flex items-center gap-3">
                        <NuesaLogo size={42} />
                        <div>
                          <p className="font-display text-base font-bold text-[#242424]">DEPT-VOTE</p>
                          <p className="text-xs text-[#5C5C58]">Official Voting Confirmation Receipt</p>
                        </div>
                      </div>
                      <StatusText tone="success" label="Accepted" />
                    </div>

                    <dl className="divide-y divide-[#E5E5E2] text-sm">
                      <div className="py-3 flex justify-between gap-4">
                        <dt className="text-[#5C5C58]">Receipt Reference</dt>
                        <dd className="font-mono font-bold text-[#242424]">{receipt.receiptCode}</dd>
                      </div>
                      <div className="py-3 flex justify-between gap-4">
                        <dt className="text-[#5C5C58]">Election</dt>
                        <dd className="font-medium text-[#242424] text-right">{receipt.electionTitle}</dd>
                      </div>
                      <div className="py-3 flex justify-between gap-4">
                        <dt className="text-[#5C5C58]">Department</dt>
                        <dd className="text-[#242424]">{receipt.departmentName}</dd>
                      </div>
                      <div className="py-3 flex justify-between gap-4">
                        <dt className="text-[#5C5C58]">Recorded At (Server Time)</dt>
                        <dd className="font-mono text-xs tabular-nums">{formatDateTime(receipt.votedAt)}</dd>
                      </div>
                    </dl>

                    <div className="p-3.5 bg-[#F7F7F5] border border-[#E5E5E2] rounded-md text-xs text-[#5C5C58] flex items-start gap-2.5">
                      <ShieldCheck className="w-4 h-4 text-[#25A937] shrink-0 mt-0.5" />
                      <span>
                        To protect ballot secrecy and prevent vote-buying or coercion, this receipt confirms participation only and intentionally omits your candidate selections.
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="no-print inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print / Save Receipt PDF
                    </button>
                  </div>
                ) : (
                  <div className="bg-white border border-[#E5E5E2] rounded-lg p-8 text-center text-sm text-[#5C5C58]">
                    Your official voting confirmation receipt will appear here immediately after you submit your ballot.
                  </div>
                )}

                <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-4 no-print">
                  <h2 className="text-base font-bold text-[#242424]">Recent Notifications</h2>
                  {notifications.length === 0 ? (
                    <p className="text-xs text-[#5C5C58]">No notifications recorded yet.</p>
                  ) : (
                    <div className="divide-y divide-[#E5E5E2]">
                      {notifications.map((n) => (
                        <div key={n.id} className="py-3 space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-[#242424]">{n.title}</span>
                            <span className="font-mono text-[#5C5C58] tabular-nums">
                              {n.channel.toUpperCase()} · {n.deliveryStatus}
                            </span>
                          </div>
                          <p className="text-xs text-[#5C5C58]">{n.body}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
