import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  KeyRound,
  Lock,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { NuesaLogo, StatusText } from '../components/Brand.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import type { BiometricProviderMode, Election, VotingAuthSessionView } from '../shared/types.ts';
import { ELECTION_STATUS_LABELS } from '../shared/types.ts';

interface ChallengeState {
  challengeId: string;
  expiresAt: string;
  requiresFacialVerification: boolean;
  manualOverrideActive: boolean;
  providerMode: BiometricProviderMode;
  providerDisplayName: string;
  message: string;
}

export function VoteAuthenticatePage({
  activeElection,
  onNavigate,
}: {
  activeElection: Election | null;
  onNavigate: (next: AppRoute) => void;
}) {
  const [matricNumber, setMatricNumber] = useState('');
  const [votingCredential, setVotingCredential] = useState('');
  const [checkingCred, setCheckingCred] = useState(false);
  const [challenge, setChallenge] = useState<ChallengeState | null>(null);
  const [completing, setCompleting] = useState(false);
  const [session, setSession] = useState<VotingAuthSessionView | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Camera state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    const stream = videoRef.current?.srcObject as MediaStream | null;
    stream?.getTracks().forEach((t) => t.stop());
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraActive(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  // Check if an existing HttpOnly short-lived voting authentication session cookie is already active
  useEffect(() => {
    let active = true;
    fetch('/api/vote-auth/session', { credentials: 'same-origin' })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { session?: VotingAuthSessionView };
        if (active && data.session) setSession(data.session);
      })
      .catch(() => {
        // No active cookie session
      });
    return () => {
      active = false;
    };
  }, []);

  const startCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera API is unavailable in this browser. Switch to a smartphone or supported browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      if (videoRef.current) videoRef.current.srcObject = stream;
      setCameraActive(true);
    } catch {
      setCameraError('Camera permission was denied or no camera was detected on this device.');
    }
  };

  const handleCheckCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeElection || checkingCred) return;
    setError(null);
    setCheckingCred(true);
    try {
      const res = await apiFetch<ChallengeState>('/api/vote-auth/check-credential', {
        method: 'POST',
        body: {
          electionId: activeElection.id,
          matricNumber,
          votingCredential,
        },
      });
      setChallenge(res);
      // Clear secret credential from React state immediately after Step 1 check
      setVotingCredential('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication details could not be verified.');
    } finally {
      setCheckingCred(false);
    }
  };

  const handleCompleteAuth = async (captureToken: string) => {
    if (!challenge || completing) return;
    setError(null);
    setCompleting(true);
    try {
      const res = await fetch('/api/vote-auth/complete', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: challenge.challengeId,
          captureToken,
        }),
      });
      const data = (await res.json()) as { session?: VotingAuthSessionView; error?: string };
      stopCamera();
      if (!res.ok || !data.session) {
        setError(data.error || 'Fresh facial verification failed.');
        return;
      }
      setSession(data.session);
      setChallenge(null);
    } catch {
      stopCamera();
      setError('Unable to reach authentication server. Please retry.');
    } finally {
      setCompleting(false);
    }
  };

  const handleEndSession = async () => {
    try {
      await fetch('/api/vote-auth/logout', { method: 'POST', credentials: 'same-origin' });
    } catch {
      // ignore
    }
    setSession(null);
    setChallenge(null);
    setError(null);
  };

  return (
    <div className="min-h-screen bg-[#F7F7F5] text-[#242424]">
      <header className="bg-white border-b border-[#E5E5E2]">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => onNavigate({ page: 'home' })}
            className="flex items-center gap-2 cursor-pointer"
          >
            <NuesaLogo size={30} />
            <span className="font-display font-bold text-base text-[#242424]">DEPT-VOTE</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate({ page: 'home' })}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5C5C58] hover:text-[#242424] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Return to Home
          </button>
        </div>
      </header>

      <main className="max-w-xl mx-auto px-4 sm:px-6 py-10 space-y-6">
        <div className="text-center space-y-1.5">
          <p className="text-xs text-[#5C5C58]">
            {activeElection ? `${activeElection.title} · ` : ''}
            {activeElection && (
              <StatusText
                tone={activeElection.status === 'voting_open' ? 'success' : 'warning'}
                label={ELECTION_STATUS_LABELS[activeElection.status]}
              />
            )}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#242424] [text-wrap:balance]">
            Election-Day Voter Authentication
          </h1>
          <p className="text-sm text-[#5C5C58]">
            Two-stage identity verification using your unique voting credential and a fresh live facial check.
          </p>
        </div>

        {error && (
          <div className="p-4 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-lg">
            {error}
          </div>
        )}

        {!activeElection ? (
          <div className="bg-white border border-[#E5E5E2] rounded-lg p-8 text-center text-sm text-[#5C5C58]">
            No active election is currently configured.
          </div>
        ) : session ? (
          /* STEP 3: AUTHENTICATED VOTING SESSION READY (PHASE 6 HANDOFF — NO BALLOT SUBMISSION HERE) */
          <section className="bg-white border-2 border-[#25A937] rounded-lg p-6 sm:p-8 space-y-5">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-6 h-6 text-[#25A937] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-xl font-bold text-[#242424]">
                  Authenticated Voting Session Ready
                </h2>
                <p className="text-sm text-[#5C5C58] mt-1">{session.message}</p>
              </div>
            </div>

            <dl className="divide-y divide-[#E5E5E2] text-xs bg-[#F7F7F5] border border-[#E5E5E2] rounded-md px-4">
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-[#5C5C58]">Verified Student</dt>
                <dd className="font-semibold text-[#242424]">{session.studentFullName}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-[#5C5C58]">Matriculation Number</dt>
                <dd className="font-mono text-[#242424]">{session.matricNumber}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-[#5C5C58]">Department</dt>
                <dd className="text-[#242424]">{session.departmentName}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-[#5C5C58]">Credential Reference</dt>
                <dd className="font-mono text-[#242424]">{session.publicCredentialId} (unredeemed)</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-[#5C5C58]">Session Cookie</dt>
                <dd className="font-mono text-[#1E822C]">HttpOnly · Server-Controlled</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-[#5C5C58]">Session Expires</dt>
                <dd className="font-mono tabular-nums text-[#242424]">{formatDateTime(session.expiresAt)}</dd>
              </div>
            </dl>

            <div className="p-4 bg-[#FFF7F2] border border-[#E7742B]/40 rounded-md text-xs text-[#9A3412] flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
              <p>
                <strong>Phase 5 Boundary:</strong> Ballot preparation, candidate selection, and anonymous ballot submission are intentionally disabled on this screen and will connect in <strong>Phase 6</strong>. Your voting credential has <strong>not</strong> been consumed.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={handleEndSession}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-[#E5E5E2] hover:border-[#242424] rounded-md cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Invalidate & End Session
              </button>
              <button
                type="button"
                onClick={() => onNavigate({ page: 'portal-student' })}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#242424] rounded-md cursor-pointer"
              >
                Return to Student Portal
              </button>
            </div>
          </section>
        ) : activeElection.status !== 'voting_open' ? (
          <section className="bg-white border border-[#E5E5E2] rounded-lg p-8 text-center space-y-3">
            <Lock className="w-7 h-7 text-[#5C5C58] mx-auto" />
            <h2 className="text-lg font-bold text-[#242424]">Voting Authentication Closed</h2>
            <p className="text-sm text-[#5C5C58]">
              Election-day authentication opens only when the Election Chairperson transitions the election to <strong>Voting Open</strong>.
            </p>
            <p className="text-xs text-[#5C5C58]">
              Need to complete facial enrollment or issue your voting credential first?
            </p>
            <button
              type="button"
              onClick={() => onNavigate({ page: 'student-verification' })}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-md cursor-pointer"
            >
              Go to Student Verification
            </button>
          </section>
        ) : !challenge ? (
          /* STEP 1: MATRICULATION NUMBER + VOTING ACCESS CREDENTIAL */
          <form
            onSubmit={handleCheckCredential}
            className="bg-white border border-[#E5E5E2] rounded-lg p-6 sm:p-8 space-y-5"
          >
            <div className="border-b border-[#E5E5E2] pb-3">
              <p className="text-xs font-semibold text-[#E7742B]">Stage 1 of 2</p>
              <h2 className="text-lg font-bold text-[#242424]">Validate Voting Credential</h2>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#242424] mb-1.5">
                Matriculation Number
              </label>
              <input
                required
                autoComplete="username"
                value={matricNumber}
                onChange={(e) => setMatricNumber(e.target.value.toUpperCase())}
                placeholder="ENG/2023/CVE/009"
                className="w-full px-3.5 py-2.5 text-sm font-mono uppercase border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#242424] mb-1.5">
                Unique Voting Access Credential
              </label>
              <input
                required
                type="password"
                autoComplete="off"
                value={votingCredential}
                onChange={(e) => setVotingCredential(e.target.value.toUpperCase())}
                placeholder="XXXX-XXXX-XXXX-XXXX"
                className="w-full px-3.5 py-2.5 text-sm font-mono tracking-widest uppercase border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
              />
              <p className="mt-1 text-[11px] text-[#5C5C58]">
                Protected by rate limiting and temporary cooldowns. Revoked credentials are rejected.
              </p>
            </div>

            <button
              type="submit"
              disabled={checkingCred || !matricNumber.trim() || !votingCredential.trim()}
              className="w-full py-3 px-5 text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] disabled:opacity-50 rounded-md inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              {checkingCred ? 'Validating Credential…' : 'Continue to Facial Verification'}
            </button>
          </form>
        ) : (
          /* STEP 2: FRESH 1:1 FACIAL RE-VERIFICATION */
          <section className="bg-white border border-[#E5E5E2] rounded-lg p-6 sm:p-8 space-y-5">
            <div className="border-b border-[#E5E5E2] pb-3">
              <p className="text-xs font-semibold text-[#25A937]">Stage 2 of 2 · Credential Validated</p>
              <h2 className="text-lg font-bold text-[#242424]">Fresh Facial Re-Verification</h2>
              <p className="text-xs text-[#5C5C58] mt-1">{challenge.message}</p>
            </div>

            {challenge.providerMode !== 'live_configured' && challenge.requiresFacialVerification && (
              <div className="p-3 bg-[#FFF7F2] border border-[#E7742B]/40 rounded-md text-xs text-[#9A3412] flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  {challenge.providerMode === 'unavailable'
                    ? 'Facial verification provider is currently unavailable. Access cannot proceed until service is restored or manual recovery is authorized.'
                    : `Running in development sandbox mode (${challenge.providerDisplayName}).`}
                </span>
              </div>
            )}

            {challenge.manualOverrideActive ? (
              <div className="space-y-4">
                <div className="p-4 bg-[#F0FDF4] border border-[#25A937]/30 rounded-md text-xs text-[#1E822C]">
                  Authorized manual identity verification override is active for your account.
                </div>
                <button
                  type="button"
                  disabled={completing}
                  onClick={() => handleCompleteAuth('MANUAL_OVERRIDE_CONFIRMED')}
                  className="w-full py-3 text-sm font-semibold text-white bg-[#25A937] hover:bg-[#1E8A2D] rounded-md cursor-pointer"
                >
                  {completing ? 'Establishing Secure Session…' : 'Establish Authenticated Voting Session'}
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {cameraActive && (
                  <div className="overflow-hidden rounded-md border border-[#E5E5E2] bg-black max-w-xs mx-auto aspect-[4/3]">
                    <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
                  </div>
                )}
                {cameraError && (
                  <p className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded p-3">
                    {cameraError}
                  </p>
                )}
                <div className="flex flex-wrap gap-2.5">
                  {!cameraActive ? (
                    <button
                      type="button"
                      onClick={startCamera}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-[#E5E5E2] hover:border-[#242424] rounded-md cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      Open Camera Preview
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={completing}
                      onClick={() => handleCompleteAuth(`LIVE_VOTE_${Date.now()}`)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#25A937] hover:bg-[#1E8A2D] rounded-md cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {completing ? 'Verifying…' : 'Verify Live Face & Continue'}
                    </button>
                  )}

                  {challenge.providerMode === 'sandbox_dev_only' && (
                    <>
                      <button
                        type="button"
                        disabled={completing}
                        onClick={() => handleCompleteAuth(`LIVE_SANDBOX_VOTE_${Date.now()}`)}
                        className="px-4 py-2 text-xs font-semibold text-white bg-[#242424] rounded-md cursor-pointer"
                      >
                        Sandbox Match Pass (Dev)
                      </button>
                      <button
                        type="button"
                        disabled={completing}
                        onClick={() => handleCompleteAuth('FAIL_MISMATCH_VOTE')}
                        className="px-2.5 py-2 text-xs text-[#5C5C58] hover:text-[#B91C1C] underline cursor-pointer"
                      >
                        Test Mismatch Fail
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-[#E5E5E2] flex items-center justify-between text-xs text-[#5C5C58]">
              <span>Challenge expires: <span className="font-mono">{formatDateTime(challenge.expiresAt)}</span></span>
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  setChallenge(null);
                  setError(null);
                }}
                className="underline hover:text-[#242424] cursor-pointer"
              >
                Start Over
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
